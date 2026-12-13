// The switch between the wallet and the vault as the browser emulator (and Android) draws it: a
// glass capsule with a thumb that slides. On iOS it is the system's segmented control (PlaceSwitch.tsx).
import React from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';
import { Glyph } from '../Home';
import { Glass, glassEdge } from './Glass';

// Where you are, and the way to the other place: the wallet on the left, the vault on the right.
// `side` runs from 0 (wallet) to 1 (vault) and follows a drag between them.
export function PlaceSwitch({ place, side, onChange }: { place: 'wallet' | 'vault'; side: Animated.Value; onChange: (place: 'wallet' | 'vault') => void }) {
  const lit = (at: number) => side.interpolate({ inputRange: [0, 1], outputRange: at ? [.62, 1] : [1, .62] });
  return <Glass style={d.switch} tint="rgba(255,255,255,.13)" blur={22}>
    <Animated.View style={[d.thumb, { transform: [{ translateX: side.interpolate({ inputRange: [0, 1], outputRange: [0, 46] }) }] }]}/>
    {(['wallet', 'vault'] as const).map((value, at) => <Pressable key={value} accessibilityRole="tab" accessibilityLabel={value === 'wallet' ? 'Wallet' : 'Vault'}
      aria-selected={place === value} accessibilityState={{ selected: place === value }} testID={`tab-${value}`} onPress={() => onChange(value)} style={d.segment}>
      <Animated.View style={{ opacity: lit(at) }}><Glyph name={value === 'wallet' ? 'wallet' : 'shield'} size={18}/></Animated.View>
    </Pressable>)}
  </Glass>;
}

const d = StyleSheet.create({
  switch: { flexDirection: 'row', height: 40, padding: 3, borderRadius: 20, boxShadow: glassEdge },
  segment: { width: 46, height: 34, alignItems: 'center', justifyContent: 'center' },
  thumb: { position: 'absolute', left: 3, top: 3, width: 46, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,.26)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.3), 0 2px 10px rgba(0,0,0,.18)' },
});
