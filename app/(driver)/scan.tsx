import React, { useState, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Image, Alert, Dimensions } from 'react-native';
import { Text, Button, ActivityIndicator, Portal, Modal } from 'react-native-paper';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import axios from 'axios';
import { useInvoiceStore } from '../../stores/invoiceStore';
import { theme } from '../../constants/theme';
import { API_CONFIG } from '../../constants/config';
import { X, Camera, Zap, Image as ImageIcon, Check, RotateCcw } from 'lucide-react-native';

const { width, height } = Dimensions.get('window');

export default function ScanScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [photo, setPhoto] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const [resultData, setResultData] = useState<any>(null);
  const [camera, setCamera] = useState<any>(null);
  
  const { addInvoice } = useInvoiceStore();
  const router = useRouter();

  if (!permission) {
    return <View style={styles.container}><ActivityIndicator /></View>;
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>Nous avons besoin de votre permission pour utiliser la caméra</Text>
        <Button mode="contained" onPress={requestPermission} style={styles.btn}>
          Accorder la permission
        </Button>
      </View>
    );
  }

  const takePicture = async () => {
    if (camera) {
      const data = await camera.takePictureAsync();
      setPhoto(data.uri);
    }
  };

  const processInvoice = async () => {
    if (!photo) return;
    setIsProcessing(true);
    
    try {
      const formData = new FormData();
      // @ts-ignore
      formData.append('image', {
        uri: photo,
        type: 'image/jpeg',
        name: 'invoice.jpg',
      });

      const response = await axios.post(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.OCR}`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      const data = response.data;
      
      // Vérifier que l'extraction a réussi (pas de "None")
      const clientName = data.client_name;
      const address = data.address;
      
      if (!clientName || clientName === 'None' || !address || address === 'None') {
        Alert.alert(
          'Extraction incomplète', 
          'L\'IA n\'a pas pu lire correctement la facture. Essayez de reprendre la photo avec un meilleur éclairage.',
          [{ text: 'OK' }]
        );
        setIsProcessing(false);
        return;
      }

      const newInvoice = {
        id: 'inv-' + Date.now(),
        imageUri: photo,
        clientName: clientName,
        clientAddress: address,
        amount: data.amount || 0,
        currency: 'TND',
        date: data.date || new Date().toISOString().split('T')[0],
        status: data.latitude ? 'scanned' : 'pending',
        latitude: data.latitude || 36.8065,
        longitude: data.longitude || 10.1815,
        scannedAt: new Date().toISOString(),
      };

      setResultData(data);
      addInvoice(newInvoice);
      setShowResult(true);
    } catch (error) {
      console.error('OCR Error:', error);
      Alert.alert('Erreur', 'Impossible de traiter la facture. Vérifiez votre connexion au serveur.');
    } finally {
      setIsProcessing(false);
    }
  };

  const reset = () => {
    setPhoto(null);
    setShowResult(false);
    setResultData(null);
  };

  return (
    <View style={styles.container}>
      {!photo ? (
        <CameraView style={styles.camera} ref={(ref) => setCamera(ref)}>
          <View style={styles.overlay}>
            <TouchableOpacity style={styles.closeBtn} onPress={() => router.back()}>
              <X color="#fff" size={28} />
            </TouchableOpacity>
            
            <View style={styles.scanFrame}>
              <View style={[styles.corner, styles.tl]} />
              <View style={[styles.corner, styles.tr]} />
              <View style={[styles.corner, styles.bl]} />
              <View style={[styles.corner, styles.br]} />
              <Text style={styles.frameText}>Placez la facture dans le cadre</Text>
            </View>

            <View style={styles.controls}>
              <TouchableOpacity style={styles.iconBtn}>
                <ImageIcon color="#fff" size={24} />
              </TouchableOpacity>
              
              <TouchableOpacity style={styles.shutter} onPress={takePicture}>
                <View style={styles.shutterInner} />
              </TouchableOpacity>
              
              <TouchableOpacity style={styles.iconBtn}>
                <Zap color="#fff" size={24} />
              </TouchableOpacity>
            </View>
          </View>
        </CameraView>
      ) : (
        <View style={styles.previewContainer}>
          <Image source={{ uri: photo }} style={styles.preview} />
          
          <View style={styles.previewOverlay}>
            <Text style={styles.previewTitle}>Facture capturée</Text>
            
            <View style={styles.previewActions}>
              <Button 
                mode="outlined" 
                onPress={reset} 
                style={styles.previewBtn}
                textColor="#fff"
                icon={() => <RotateCcw size={18} color="#fff" />}
              >
                Reprendre
              </Button>
              <Button 
                mode="contained" 
                onPress={processInvoice} 
                loading={isProcessing}
                disabled={isProcessing}
                style={[styles.previewBtn, { backgroundColor: theme.colors.primary }]}
                icon={() => <Check size={18} color="#fff" />}
              >
                Traiter
              </Button>
            </View>
          </View>
        </View>
      )}

      {/* Result Modal */}
      <Portal>
        <Modal 
          visible={showResult} 
          onDismiss={() => setShowResult(false)} 
          contentContainerStyle={styles.modal}
        >
          <View style={styles.successIcon}>
            <Check color="#fff" size={40} />
          </View>
          <Text style={styles.modalTitle}>Extraction réussie !</Text>
          <View style={styles.modalData}>
            <Text style={styles.dataLabel}>Client:</Text>
            <Text style={styles.dataValue}>{resultData?.client_name || 'Inconnu'}</Text>
            <Text style={styles.dataLabel}>Adresse:</Text>
            <Text style={styles.dataValue}>{resultData?.address || 'Non détectée'}</Text>
            <Text style={styles.dataLabel}>Localisation:</Text>
            <Text style={styles.dataValue}>
              {resultData?.latitude ? `📍 ${resultData.latitude.toFixed(4)}, ${resultData.longitude.toFixed(4)}` : '⚠️ GPS Non trouvé'}
            </Text>
          </View>
          <Button 
            mode="contained" 
            onPress={() => router.replace('/(driver)/invoices')}
            style={styles.modalBtn}
          >
            Voir ma liste
          </Button>
          <TouchableOpacity onPress={reset}>
            <Text style={styles.modalSubBtn}>Scanner une autre facture</Text>
          </TouchableOpacity>
        </Modal>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  camera: {
    flex: 1,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.3)',
    justifyContent: 'space-between',
    padding: 24,
  },
  closeBtn: {
    marginTop: 20,
    alignSelf: 'flex-start',
  },
  scanFrame: {
    width: width * 0.85,
    height: height * 0.5,
    alignSelf: 'center',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  corner: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderColor: theme.colors.primary,
    borderWidth: 4,
  },
  tl: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0 },
  tr: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0 },
  bl: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0 },
  br: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0 },
  frameText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    padding: 8,
    borderRadius: 8,
  },
  controls: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  iconBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  shutter: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 4,
    borderColor: '#fff',
  },
  shutterInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#fff',
  },
  previewContainer: {
    flex: 1,
  },
  preview: {
    flex: 1,
    resizeMode: 'cover',
  },
  previewOverlay: {
    position: 'absolute',
    bottom: 0,
    width: '100%',
    padding: 24,
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  previewTitle: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 20,
    textAlign: 'center',
  },
  previewActions: {
    flexDirection: 'row',
    gap: 12,
  },
  previewBtn: {
    flex: 1,
    borderRadius: 12,
  },
  modal: {
    backgroundColor: '#1e293b',
    padding: 24,
    margin: 20,
    borderRadius: 24,
    alignItems: 'center',
  },
  successIcon: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: theme.colors.secondary,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#fff',
    marginBottom: 24,
  },
  modalData: {
    width: '100%',
    backgroundColor: '#0f172a',
    borderRadius: 16,
    padding: 16,
    marginBottom: 24,
  },
  dataLabel: {
    color: '#64748b',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  dataValue: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 12,
  },
  modalBtn: {
    width: '100%',
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
    marginBottom: 16,
  },
  modalSubBtn: {
    color: '#94a3b8',
    fontSize: 14,
    fontWeight: '600',
  },
  text: {
    color: '#fff',
    textAlign: 'center',
    margin: 20,
  },
  btn: {
    marginHorizontal: 40,
  },
});
