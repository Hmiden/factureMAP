import React, { useRef, useState, useEffect } from 'react';
import { View, StyleSheet, Dimensions, TouchableOpacity, SafeAreaView, Platform, FlatList } from 'react-native';
import { Text, IconButton, Button, Card } from 'react-native-paper';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { useRouter } from 'expo-router';
import { useRouteStore } from '../../stores/routeStore';
import { theme, spacing } from '../../constants/theme';
import { ArrowLeft, Navigation, MapPin, CheckCircle2, ChevronUp, ChevronDown } from 'lucide-react-native';

const { width, height } = Dimensions.get('window');

// Decode OSRM polyline (Google Encoded Polyline format)
function decodePolyline(encoded: string): { latitude: number; longitude: number }[] {
  const points: { latitude: number; longitude: number }[] = [];
  let index = 0, lat = 0, lng = 0;

  while (index < encoded.length) {
    let b, shift = 0, result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dlng;

    points.push({ latitude: lat / 1e5, longitude: lng / 1e5 });
  }
  return points;
}

export default function RouteMapScreen() {
  const { currentRoute, updateWaypointStatus } = useRouteStore();
  const router = useRouter();
  const mapRef = useRef<MapView>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [selectedWaypointIndex, setSelectedWaypointIndex] = useState(0);

  // Decode the real polyline from backend
  const routeCoords = currentRoute?.polyline 
    ? decodePolyline(currentRoute.polyline) 
    : [];

  useEffect(() => {
    if (currentRoute && mapRef.current) {
      const coords = currentRoute.waypoints.map(wp => ({
        latitude: wp.latitude,
        longitude: wp.longitude
      }));
      mapRef.current.fitToCoordinates(coords, {
        edgePadding: { top: 50, right: 50, bottom: 250, left: 50 },
        animated: true,
      });
    }
  }, [currentRoute]);

  if (!currentRoute) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyText}>Aucun trajet optimisé trouvé.</Text>
        <Button mode="contained" onPress={() => router.back()} style={styles.backBtn}>
          Retour aux factures
        </Button>
      </View>
    );
  }

  const currentWP = currentRoute.waypoints[selectedWaypointIndex];

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        provider={PROVIDER_GOOGLE}
        style={styles.map}
        initialRegion={{
          latitude: 36.8065,
          longitude: 10.1815,
          latitudeDelta: 0.05,
          longitudeDelta: 0.05,
        }}
        customMapStyle={mapStyle}
      >
        {currentRoute.waypoints.map((wp, index) => (
          <Marker
            key={wp.id}
            coordinate={{ latitude: wp.latitude, longitude: wp.longitude }}
            title={wp.clientName}
            description={wp.address}
            onPress={() => setSelectedWaypointIndex(index)}
          >
            <View style={[
              styles.markerContainer, 
              index === selectedWaypointIndex && styles.activeMarker,
              wp.status === 'delivered' && styles.deliveredMarker
            ]}>
              <Text style={styles.markerText}>{index + 1}</Text>
            </View>
          </Marker>
        ))}

        {routeCoords.length > 0 && (
          <Polyline
            coordinates={routeCoords}
            strokeColor={theme.colors.primary}
            strokeWidth={4}
          />
        )}
      </MapView>

      <SafeAreaView style={styles.overlay}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
            <ArrowLeft color="#fff" size={24} />
          </TouchableOpacity>
          <View style={styles.headerStats}>
            <Text style={styles.headerValue}>{currentRoute.totalDistance} km</Text>
            <Text style={styles.headerLabel}>Distance</Text>
          </View>
          <View style={styles.headerStats}>
            <Text style={styles.headerValue}>{currentRoute.totalDuration} min</Text>
            <Text style={styles.headerLabel}>Temps</Text>
          </View>
        </View>

        <View style={[styles.bottomSheet, isExpanded && styles.expandedSheet]}>
          <TouchableOpacity 
            style={styles.dragHandle} 
            onPress={() => setIsExpanded(!isExpanded)}
          >
            <View style={styles.handle} />
          </TouchableOpacity>

          {!isExpanded ? (
            <View style={styles.compactInfo}>
              <View style={styles.wpHeader}>
                <View style={styles.wpIconBg}>
                  <MapPin color={theme.colors.primary} size={20} />
                </View>
                <View style={styles.wpInfo}>
                  <Text style={styles.wpLabel}>Étape {selectedWaypointIndex + 1} sur {currentRoute.waypoints.length}</Text>
                  <Text style={styles.wpClient}>{currentWP.clientName}</Text>
                  <Text style={styles.wpAddress} numberOfLines={1}>{currentWP.address}</Text>
                </View>
              </View>
              
              <View style={styles.actions}>
                <Button 
                  mode="contained" 
                  onPress={() => {}} 
                  style={styles.navBtn}
                  icon={() => <Navigation size={18} color="#fff" />}
                >
                  Naviguer
                </Button>
                <IconButton 
                  icon={() => <CheckCircle2 size={24} color={theme.colors.secondary} />} 
                  onPress={() => updateWaypointStatus(currentWP.id, 'delivered')} 
                />
              </View>
            </View>
          ) : (
            <View style={styles.fullList}>
              <Text style={styles.listTitle}>Itinéraire Optimisé</Text>
              <FlatList
                data={currentRoute.waypoints}
                keyExtractor={item => item.id}
                renderItem={({ item, index }) => (
                  <TouchableOpacity 
                    style={[styles.listItem, index === selectedWaypointIndex && styles.activeListItem]}
                    onPress={() => {
                      setSelectedWaypointIndex(index);
                      setIsExpanded(false);
                    }}
                  >
                    <View style={[styles.listIndex, index === selectedWaypointIndex && styles.activeListIndex]}>
                      <Text style={styles.listIndexText}>{index + 1}</Text>
                    </View>
                    <View style={styles.listContent}>
                      <Text style={styles.listClient}>{item.clientName}</Text>
                      <Text style={styles.listAddress} numberOfLines={1}>{item.address}</Text>
                    </View>
                    {item.status === 'delivered' && (
                      <CheckCircle2 color={theme.colors.secondary} size={20} />
                    )}
                  </TouchableOpacity>
                )}
              />
            </View>
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}

const mapStyle = [
  { "elementType": "geometry", "stylers": [{ "color": "#242f3e" }] },
  { "elementType": "labels.text.fill", "stylers": [{ "color": "#746855" }] },
  { "elementType": "labels.text.stroke", "stylers": [{ "color": "#242f3e" }] },
  { "featureType": "administrative.locality", "elementType": "labels.text.fill", "stylers": [{ "color": "#d59563" }] },
  { "featureType": "poi", "elementType": "labels.text.fill", "stylers": [{ "color": "#d59563" }] },
  { "featureType": "road", "elementType": "geometry", "stylers": [{ "color": "#38414e" }] },
  { "featureType": "road", "elementType": "geometry.stroke", "stylers": [{ "color": "#212a37" }] },
  { "featureType": "road", "elementType": "labels.text.fill", "stylers": [{ "color": "#9ca5b3" }] },
  { "featureType": "water", "elementType": "geometry", "stylers": [{ "color": "#17263c" }] }
];

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  map: {
    ...StyleSheet.absoluteFillObject,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    padding: 40,
  },
  emptyText: {
    color: '#94a3b8',
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 20,
  },
  backBtn: {
    borderRadius: 12,
  },
  overlay: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    padding: 16,
    alignItems: 'center',
    gap: 16,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerStats: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    borderRadius: 12,
    padding: 8,
    alignItems: 'center',
  },
  headerValue: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
  },
  headerLabel: {
    color: '#94a3b8',
    fontSize: 10,
    textTransform: 'uppercase',
  },
  markerContainer: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#fff',
  },
  activeMarker: {
    backgroundColor: theme.colors.primary,
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  deliveredMarker: {
    backgroundColor: theme.colors.secondary,
  },
  markerText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 12,
  },
  bottomSheet: {
    position: 'absolute',
    bottom: 0,
    width: width,
    backgroundColor: '#1e293b',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 20,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.3,
        shadowRadius: 10,
      },
      android: {
        elevation: 20,
      },
    }),
  },
  expandedSheet: {
    height: height * 0.7,
  },
  dragHandle: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  handle: {
    width: 40,
    height: 4,
    backgroundColor: '#334155',
    borderRadius: 2,
  },
  compactInfo: {
    marginBottom: 8,
  },
  wpHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  wpIconBg: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#6366f120',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  wpInfo: {
    flex: 1,
  },
  wpLabel: {
    fontSize: 11,
    color: '#6366f1',
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  wpClient: {
    fontSize: 17,
    fontWeight: '800',
    color: '#fff',
  },
  wpAddress: {
    fontSize: 13,
    color: '#94a3b8',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  navBtn: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
  },
  fullList: {
    flex: 1,
  },
  listTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#fff',
    marginBottom: 16,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  activeListItem: {
    backgroundColor: '#6366f110',
    borderRadius: 12,
    marginHorizontal: -8,
    paddingHorizontal: 8,
  },
  listIndex: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  activeListIndex: {
    backgroundColor: theme.colors.primary,
  },
  listIndexText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '800',
  },
  listContent: {
    flex: 1,
  },
  listClient: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8fafc',
  },
  listAddress: {
    fontSize: 12,
    color: '#94a3b8',
  },
});
