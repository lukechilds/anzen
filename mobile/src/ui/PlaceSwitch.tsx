// The switch between the wallet and the vault, as iOS draws it: the system's segmented control
// (PlaceSwitchView, in the Anzen runtime module), which is the system's own glass on recent iOS,
// with its selection, haptics and accessibility. The browser emulator draws its own (PlaceSwitch.web.tsx).
import React from 'react';
import { Animated, NativeSyntheticEvent, ViewProps } from 'react-native';
import { requireNativeView } from 'expo';

type Place = 'wallet' | 'vault';
const Native = requireNativeView<ViewProps & { place: Place; onChange: (event: NativeSyntheticEvent<{ place: Place }>) => void }>('AnzenRuntime', 'PlaceSwitchView');

// `side` follows a drag in the drawn switch; the system's control moves when the place changes.
export function PlaceSwitch({ place, onChange }: { place: Place; side: Animated.Value; onChange: (place: Place) => void }) {
  return <Native place={place} onChange={({ nativeEvent }) => { if (nativeEvent.place !== place) onChange(nativeEvent.place); }} style={{ width: 104, height: 40 }}/>;
}
