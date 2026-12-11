// Driver selfies: take one with the front camera, upload it to the private
// "driver-selfies" bucket, and get a short-lived link to show it.
// Who can see a selfie is decided by the database (supabase/migrations/005_driver_selfies.sql).
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { supabase } from './supabase';

export const SELFIE_BUCKET = 'driver-selfies';

// Front camera only on phones (no gallery), so it is a fresh photo of the person holding the phone.
// On the web the browser offers its camera or a file.
export async function takeSelfie(): Promise<string | null> {
  if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('Allow camera access in your phone settings to take your selfie.');
  }
  const res = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    cameraType: ImagePicker.CameraType.front,
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.6,
  });
  if (res.canceled || !res.assets?.length) return null;
  return res.assets[0].uri;
}

// Uploads into the driver's own folder and returns the stored path.
export async function uploadSelfie(driverId: string, uri: string): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  const type = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  if (blob.size > 5 * 1024 * 1024) throw new Error('That photo is too large. Please take it again.');
  const path = `${driverId}/selfie-${Date.now()}.${ext}`;
  const body = Platform.OS === 'web' ? blob : await blob.arrayBuffer();
  const { error } = await supabase.storage.from(SELFIE_BUCKET).upload(path, body, { contentType: type, upsert: true });
  if (error) throw error;
  return path;
}

// A link to show the selfie, valid for an hour. Null when there is none or she may not see it.
export function useSelfieUrl(path: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!path) return;
    let dead = false;
    supabase.storage
      .from(SELFIE_BUCKET)
      .createSignedUrl(path, 3600)
      .then(({ data }: { data: { signedUrl: string } | null }) => {
        if (!dead) setUrl(data?.signedUrl ?? null);
      });
    return () => {
      dead = true;
    };
  }, [path]);
  return url;
}
