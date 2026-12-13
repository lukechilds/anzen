// The bar of buttons at the top of a screen, which stays put while the screen scrolls beneath it.
// On iOS 26 and later the system blurs and fades what passes under it (EdgeBarView, in the Anzen
// runtime module). The browser emulator fades and blurs it itself (EdgeBar.web.tsx).
import React from 'react';
import { Platform, View, ViewProps } from 'react-native';
import { requireNativeView } from 'expo';

const Native = Platform.OS === 'ios' ? requireNativeView<ViewProps & { watch: string; edge: string; off: boolean }>('AnzenRuntime', 'EdgeBarView') : null;

// `watch` names the screen under the bar, so the bar finds its scrolling view again when that
// changes. `edge` is the edge of the screen the bar sits at. `off` while nothing reaches under it.
export function EdgeBar({ watch, edge = 'top', off = false, ...props }: ViewProps & { watch: string; edge?: 'top' | 'bottom'; off?: boolean }) {
  return Native ? <Native watch={watch} edge={edge} off={off} {...props}/> : <View pointerEvents="box-none" {...props}/>;
}
// The browser's own blur under the top bar: nothing to add on a device.
export function TopBlur(_: { shown: boolean }) { return null; }
