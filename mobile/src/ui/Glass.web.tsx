// Glass in the browser emulator: a backdrop filter. A device uses the system's blur (Glass.tsx).
import React from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

export const liquid = false;
export const glassEdge = 'inset 0 1px 0 rgba(255,255,255,.2), inset 0 0 0 .5px rgba(255,255,255,.1)';

// Nothing to add over a page's backdrop here: the landscape blurs and dims itself wherever it
// is one (`soft`, in Landscape.web.tsx), as it does on an iPhone.
export function Frost() { return null; }

export function Glass({ style, children, tint = 'rgba(255,255,255,.085)', blur = 26 }: {
  style?: StyleProp<ViewStyle>; children?: React.ReactNode; tint?: string; blur?: number; interactive?: boolean;
}) {
  const filter = `blur(${blur}px) saturate(1.4)`;
  return <View style={[{ overflow: 'hidden', backgroundColor: tint }, { backdropFilter: filter, WebkitBackdropFilter: filter } as object, style]}>{children}</View>;
}
