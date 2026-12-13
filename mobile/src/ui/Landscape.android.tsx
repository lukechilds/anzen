// Android has no landscape yet: each scene is its plain ground colour.
import React from 'react';
import { StyleSheet, View } from 'react-native';

export type Scene = 'wallet' | 'locked' | 'open' | 'first';
export type Scrub = { to: Scene; t: number } | null;

const ground: Record<Scene, string> = { wallet: '#0C0A13', locked: '#08090B', open: '#07100E', first: '#08090B' };

export function Landscape({ scene }: { scene: Scene; scrub?: Scrub; leans?: boolean; soft?: boolean }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ground[scene] }]}/>;
}

export function LandscapeFade(_: { scene: Scene; scrub?: Scrub; top: number; bottom: number; leans?: boolean }) { return null; }

// The browser's landscape can be slowed for the design page; a device's plays at its own pace.
export const LandscapePace = React.createContext({ slow: 1 });

// The app icon is drawn by the browser's landscape (Landscape.web.tsx), for the design page and
// for the icon's own file. A device has no use for it.
export function drawIcon(_canvas: unknown, _options?: { stride?: number; dot?: number }) {}
