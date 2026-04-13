import os
import time
import requests
import json
import re
import numpy as np
import cv2
from fastapi import FastAPI, HTTPException, UploadFile, File
from pydantic import BaseModel
from typing import List, Optional
from datetime import datetime, timedelta

# --- Dependencies for Real Logic ---
import easyocr
from geopy.geocoders import Nominatim
from geopy.exc import GeocoderTimedOut, GeocoderServiceError
from langchain_groq import ChatGroq
from langchain_core.messages import HumanMessage
from langchain_core.prompts import PromptTemplate
from ortools.constraint_solver import routing_enums_pb2, pywrapcp

from dotenv import load_dotenv
load_dotenv()

# --- Configuration ---
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
OSRM_BASE_URL = "https://router.project-osrm.org"
TEMPS_LIVRAISON_MIN = 20 # 20 mins per stop as per Colab

# --- Initialization ---
app = FastAPI(title="FactureMAP API - Pro Edition")

# Initialize EasyOCR
print("⏳ Initialisation EasyOCR...")
reader = easyocr.Reader(['fr', 'en'], gpu=False)

# Initialize Groq LLM
llm = ChatGroq(
    model="llama-3.3-70b-versatile",
    temperature=0.0,
    groq_api_key=GROQ_API_KEY
)

# Initialize Geopy
geolocator = Nominatim(user_agent="facturemap_v2", timeout=10)

# --- Models ---
class Waypoint(BaseModel):
    id: str
    latitude: float
    longitude: float
    address: str
    client_name: str

class OptimizationRequest(BaseModel):
    driver_id: str
    start_latitude: float
    start_longitude: float
    waypoints: List[Waypoint]
    start_address: Optional[str] = None
    end_address: Optional[str] = None
    start_time: Optional[str] = None

class OptimizationResponse(BaseModel):
    route_id: str
    optimized_waypoints: List[Waypoint]
    total_distance_km: float
    total_duration_min: float
    polyline: str

# --- Extraction Logic (LLM + Geopy) ---

# --- Extraction Logic (Strict Alignment with Colab Notebook) ---

extraction_prompt = PromptTemplate.from_template("""
You are a highly stable AI assistant specialized in extracting Tunisian corporate data from noisy OCR text.
Your goal is to extract the company name and its city with postal code.

Rules:
- City MUST be in Tunisia.
- Characters often swap in OCR (Z->2, O->0, S->5). Always correct them.
- If you find only the city, provide the valid 4-digit Tunisian postal code.
- Ignore street names, keep ONLY City + Postal Code.

### Examples:
Text: "STE ALPHA ZRE RUE PASTEUR ARIANA 2O8O"
Result: {{"label": "STE ALPHA", "adresse": "Ariana 2080"}}

Text: "PHARMACIE DE LA MARSA TUNIS 1050 TEL 71..."
Result: {{"label": "PHARMACIE DE LA MARSA", "adresse": "La Marsa 1050"}}

Text: "bm-æquipement Mega-PC Mégrine 2033"
Result: {{"label": "bm-æquipement", "adresse": "Mégrine 2033"}}

Text: "BOUTIQUE ENNASR 2 TUNLS"
Result: {{"label": "BOUTIQUE ENNASR 2", "adresse": "Tunis 2037"}}

### Text to extract:
{input}
""")

def extract_info_colab(text_input: str):
    """Exact copy of the extract_info logic from the notebook."""
    formatted_prompt = extraction_prompt.format(input=text_input)
    response = llm.invoke([HumanMessage(content=formatted_prompt)])
    text = response.content

    code_blocks = re.findall(r'```(json)?\n(.*?)```', text, re.DOTALL)
    if code_blocks:
        json_text = code_blocks[0][1].strip()
    else:
        start = text.find('{')
        end = text.rfind('}')
        if start != -1 and end != -1 and end > start:
            json_text = text[start:end+1].strip()
        else:
            print("No JSON found in response.")
            return {"label": "None", "adresse": "None"}

    try:
        info = json.loads(json_text)
    except json.JSONDecodeError:
        if not json_text.endswith('}'):
            json_text_fixed = json_text + "}"
            try:
                info = json.loads(json_text_fixed)
            except:
                return {"label": "None", "adresse": "None"}
        else:
            return {"label": "None", "adresse": "None"}

    for key in ["label", "adresse"]:
        if key not in info or info[key] is None or info[key] == "":
            info[key] = "None"

    return info

def safe_geocode(address_str, retries=3):
    """Geocoding restricted to Tunisia."""
    if not address_str or address_str == "None" or "non available" in address_str.lower():
        return None, None, "Adresse manquante"
        
    for attempt in range(retries):
        try:
            # Force search in Tunisia with country_codes='tn'
            location = geolocator.geocode(address_str, language="fr", country_codes="tn")
            if location:
                return location.latitude, location.longitude, location.address
            return None, None, "Non trouvé en Tunisie"
        except (GeocoderTimedOut, GeocoderServiceError):
            if attempt < retries - 1:
                time.sleep(1)
            else:
                return None, None, "Erreur Geocoder"

# --- Optimization Logic (OR-Tools + OSRM) ---

def get_osrm_table(points):
    """Fetch real road distance/duration matrix from OSRM."""
    coords_str = ";".join(f"{p['lon']},{p['lat']}" for p in points)
    url = f"{OSRM_BASE_URL}/table/v1/driving/{coords_str}?annotations=distance,duration"
    
    try:
        resp = requests.get(url, timeout=15)
        data = resp.json()
        if data.get("code") == "Ok":
            # Durations in seconds, distances in meters
            return np.array(data["distances"]) / 1000.0, np.array(data["durations"]) / 60.0
        return None, None
    except Exception as e:
        print(f"OSRM Error: {e}")
        return None, None

def solve_tsp(matrix_int, has_end_node=False):
    """Solve the TSP using Google OR-Tools."""
    n = len(matrix_int)
    if has_end_node:
        # Start at 0, End at n-1
        manager = pywrapcp.RoutingIndexManager(n, 1, [0], [n-1])
    else:
        # Standard closed loop starting at 0
        manager = pywrapcp.RoutingIndexManager(n, 1, 0)
        
    routing = pywrapcp.RoutingModel(manager)

    def transit_callback(from_idx, to_idx):
        return matrix_int[manager.IndexToNode(from_idx)][manager.IndexToNode(to_idx)]

    cb_idx = routing.RegisterTransitCallback(transit_callback)
    routing.SetArcCostEvaluatorOfAllVehicles(cb_idx)

    search_params = pywrapcp.DefaultRoutingSearchParameters()
    search_params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    search_params.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    search_params.time_limit.seconds = 5

    solution = routing.SolveWithParameters(search_params)
    if not solution:
        return None

    route = []
    idx = routing.Start(0)
    while not routing.IsEnd(idx):
        route.append(manager.IndexToNode(idx))
        idx = solution.Value(routing.NextVar(idx))
    # We don't necessarily return to depot in the mobile app view if it's a one-way trip, 
    # but the Colab logic shows a full loop. I'll stick to a path for the driver.
    return route

# --- Endpoints ---

@app.post("/api/ocr/invoice")
async def process_invoice_ocr(image: UploadFile = File(...)):
    try:
        # 1. OCR with EasyOCR (simulating PyTesseract's behavior in Colab)
        contents = await image.read()
        nparr = np.frombuffer(contents, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        
        # Simple grayscale conversion like in Colab
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        
        # detail=0 returns lines of text
        results = reader.readtext(gray, detail=0)
        text_input = "\n".join(results)
        
        if not text_input.strip():
            raise HTTPException(status_code=400, detail="Aucun texte détecté")

        # 2. Extract structured Info with Strict Colab Logic
        info = extract_info_colab(text_input)

        # 3. Geocode with Geopy (For coords but keep LLM's address for display)
        address_to_geocode = info.get("adresse", "")
        lat, lon, _ = safe_geocode(address_to_geocode)
        
        return {
            "client_name": info.get("label", "Inconnu"),
            "address": info.get("adresse", "Non trouvé"),
            "latitude": lat,
            "longitude": lon,
            "status": "success" if lat else "failed_geocoding"
        }
    except Exception as e:
        print(f"Server Error: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/optimize-route", response_model=OptimizationResponse)
async def optimize_route(request: OptimizationRequest):
    try:
        # 1. Resolve start location
        start_lat = request.start_latitude
        start_lon = request.start_longitude
        
        if request.start_address and request.start_address.strip() != "":
            lat, lon, _ = safe_geocode(request.start_address)
            if lat and lon:
                start_lat = lat
                start_lon = lon

        points = [{"lat": start_lat, "lon": start_lon, "id": "start"}]
        for wp in request.waypoints:
            points.append({"lat": wp.latitude, "lon": wp.longitude, "id": wp.id})
            
        has_end_node = False
        if request.end_address and request.end_address.strip() != "":
            lat, lon, _ = safe_geocode(request.end_address)
            if lat and lon:
                points.append({"lat": lat, "lon": lon, "id": "end"})
                has_end_node = True
        
        # 2. Get road matrix
        dist_matrix, dur_matrix = get_osrm_table(points)
        
        if dist_matrix is None:
            return {
                "route_id": f"route-{int(time.time())}",
                "optimized_waypoints": request.waypoints,
                "total_distance_km": 0,
                "total_duration_min": 0,
                "polyline": ""
            }

        # 3. Solve TSP with OR-Tools
        dur_matrix_int = (dur_matrix * 100).astype(int).tolist()
        best_order_indices = solve_tsp(dur_matrix_int, has_end_node=has_end_node)

        if not best_order_indices:
             raise Exception("Échec de l'optimisation")

        # 4. Order waypoints and calculate totals
        optimized_waypoints = []
        ordered_points_for_polyline = [points[0]] # Always start at the depot
        
        total_dist = 0
        total_dur = 0
        
        for k in range(len(best_order_indices) - 1):
            curr_idx = best_order_indices[k]
            next_idx = best_order_indices[k+1]
            total_dist += dist_matrix[curr_idx][next_idx]
            total_dur += dur_matrix[curr_idx][next_idx]
            
            if next_idx != 0: 
                # If not returning to depot
                ordered_points_for_polyline.append(points[next_idx])
                # Only add to waypoints list if it's an actual invoice (not start and not end)
                if not (has_end_node and next_idx == len(points) - 1):
                    optimized_waypoints.append(request.waypoints[next_idx - 1])

        total_dur += len(optimized_waypoints) * TEMPS_LIVRAISON_MIN

        # 5. Get Polyline for the ENTIRE OPTIMIZED route
        coords_str = ";".join(f"{p['lon']},{p['lat']}" for p in ordered_points_for_polyline)
        route_url = f"{OSRM_BASE_URL}/route/v1/driving/{coords_str}?overview=full"
        route_resp = requests.get(route_url).json()
        polyline = route_resp["routes"][0]["geometry"] if route_resp.get("code") == "Ok" else ""

        return {
            "route_id": f"route-{int(time.time())}",
            "optimized_waypoints": optimized_waypoints,
            "total_distance_km": round(total_dist, 2),
            "total_duration_min": int(total_dur),
            "polyline": polyline
        }
    except Exception as e:
        print(f"Optimization Error: {e}")
        raise HTTPException(status_code=500, detail=str(e))

if __name__ == "__main__":
    import uvicorn
    # Use 0.0.0.0 to allow access from local network (mobile phone)
    uvicorn.run(app, host="0.0.0.0", port=8000)
