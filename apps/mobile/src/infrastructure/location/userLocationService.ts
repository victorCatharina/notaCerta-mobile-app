import { Platform } from "react-native";
import * as Location from "expo-location";

export interface UserCoordinates {
  lat: number;
  lng: number;
}

/**
 * Safely retrieves device coordinates for radius-based community price searches.
 * Never throws if permission is denied or location services are unavailable.
 */
export async function getCurrentCoordinates(
  requestPermission = false
): Promise<UserCoordinates | null> {
  if (Platform.OS === "web") {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return null;
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 5000, maximumAge: 300_000 }
      );
    });
  }

  try {
    const existing = await Location.getForegroundPermissionsAsync();
    let granted = existing.granted;
    if (!granted && requestPermission && existing.canAskAgain) {
      const asked = await Location.requestForegroundPermissionsAsync();
      granted = asked.granted;
    }
    if (!granted) return null;

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: 300_000,
    });
    if (lastKnown?.coords) {
      return {
        lat: lastKnown.coords.latitude,
        lng: lastKnown.coords.longitude,
      };
    }

    const current = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      lat: current.coords.latitude,
      lng: current.coords.longitude,
    };
  } catch {
    return null;
  }
}
