// Glass: a surface the landscape shows through. On iOS 26 and later it is the system's Liquid
// Glass; before that, and on Android, the system's blur with a faint tint and a lit top edge. The
// browser emulator uses a backdrop filter (Glass.web.tsx).
import React from 'react';
import { Platform, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';

// Whether this is an iPhone with the system's Liquid Glass (iOS 26 and later).
export const liquid = Platform.OS === 'ios' && isLiquidGlassAvailable();
// The lit edge the older glass draws for itself. Liquid Glass has its own.
export const glassEdge = liquid ? undefined : 'inset 0 1px 0 rgba(255,255,255,.2), inset 0 0 0 .5px rgba(255,255,255,.1)';

// A page's backdrop: the landscape behind it blurred until it is only its colours, and dimmed
// just enough for white text to read on it. On an iPhone the landscape blurs itself (its `soft`):
// the system's blurs all grey the colours, which are the point. Android dims it instead.
export function Frost() {
  if (Platform.OS === 'ios') return null;
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(6,6,7,.86)' }]}/>;
}

export function Glass({ style, children, tint = 'rgba(255,255,255,.085)', blur = 26, interactive = false }: {
  style?: StyleProp<ViewStyle>; children?: React.ReactNode; tint?: string; blur?: number;
  // Glass that is pressed (a button) answers the touch.
  interactive?: boolean;
}) {
  if (liquid) return <GlassView glassEffectStyle="regular" colorScheme="dark" isInteractive={interactive} style={[{ overflow: 'hidden' }, style, { boxShadow: undefined }]}>{children}</GlassView>;
  return <View style={[{ overflow: 'hidden' }, style]}>
    <BlurView pointerEvents="none" tint="dark" intensity={blur} style={StyleSheet.absoluteFill}/>
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tint }]}/>
    {children}
  </View>;
}
