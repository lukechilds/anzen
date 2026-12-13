// A bar of buttons at the top or bottom of a screen, in the browser emulator. What scrolls under
// the top one blurs (a strip of backdrop filters under the buttons), and fades (ui/Landscape's fade).
// A device leaves this to the system (EdgeBar.tsx).
import React from 'react';
import { View, ViewProps, ViewStyle } from 'react-native';

export function EdgeBar({ watch: _watch, edge: _edge, off: _off, ...props }: ViewProps & { watch: string; edge?: 'top' | 'bottom'; off?: boolean }) {
  return <View pointerEvents="box-none" {...props}/>;
}
// Stronger blur nearer the top. Shown once something has scrolled, so a still screen is untouched.
export function TopBlur({ shown }: { shown: boolean }) {
  if (!shown) return null;
  return <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 118, zIndex: 6 }}>
    {[[2, 58, 90], [6, 35, 62], [12, 22, 48]].map(([blur, start, end]) => {
      const fade = `linear-gradient(to bottom,#000 ${start}%,transparent ${end}%)`;
      const effect: ViewStyle & React.CSSProperties = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        backdropFilter: `blur(${blur}px)`, WebkitBackdropFilter: `blur(${blur}px)`, maskImage: fade, WebkitMaskImage: fade };
      return <View key={blur} style={effect}/>;
    })}
  </View>;
}
