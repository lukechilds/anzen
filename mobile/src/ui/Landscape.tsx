// The landscape behind the wallet and the vault, drawn natively (LandscapeView.swift, in the
// Anzen runtime module). The browser emulator draws its own on a canvas (Landscape.web.tsx).
import React from 'react';
import { StyleSheet, ViewProps } from 'react-native';
import { requireNativeView } from 'expo';

export type Scene = 'wallet' | 'locked' | 'open' | 'first';
// While a finger drags between two scenes, how far it has carried the change towards `to`.
export type Scrub = { to: Scene; t: number } | null;

const Native = requireNativeView<ViewProps & { scene: string; scrubTo: string; scrubAmount: number; fadeTop?: number; fadeBottom?: number; leans?: boolean; soft?: boolean }>('AnzenRuntime', 'LandscapeView');

// With `leans`, the camera moves a little with the way the phone is held, so the near hills shift
// against the far ones: for the wallet's and the vault's own screens. With `soft`, the picture is
// blurred until only its colours are left, as the backdrop of a page laid over it.
export function Landscape({ scene, scrub = null, leans = false, soft = false }: { scene: Scene; scrub?: Scrub; leans?: boolean; soft?: boolean }) {
  return <Native pointerEvents="none" aria-hidden style={StyleSheet.absoluteFill} scene={scene} scrubTo={scrub?.to ?? ''} scrubAmount={scrub?.t ?? 0} leans={leans} soft={soft}/>;
}

// The same picture again, laid over the screen's content and shown only in a band at the top and
// a band at the bottom (heights in points), each fading away towards the middle: what scrolls
// under the bar at the top, or under the buttons at the bottom, fades into the landscape.
export function LandscapeFade({ scene, scrub = null, top, bottom, leans = false }: { scene: Scene; scrub?: Scrub; top: number; bottom: number; leans?: boolean }) {
  return <Native pointerEvents="none" aria-hidden style={StyleSheet.absoluteFill} fadeTop={top} fadeBottom={bottom}
    scene={scene} scrubTo={scrub?.to ?? ''} scrubAmount={scrub?.t ?? 0} leans={leans}/>;
}

// The browser's landscape can be slowed for the design page; a device's plays at its own pace.
export const LandscapePace = React.createContext({ slow: 1 });

// The app icon is drawn by the browser's landscape (Landscape.web.tsx), for the design page and
// for the icon's own file. A device has no use for it.
export function drawIcon(_canvas: unknown, _options?: { stride?: number; dot?: number }) {}
