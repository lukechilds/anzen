import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

// A phone in the signer's finish: an anodised metal body with a bright machined edge, lit from
// the top left, a two-layer shadow, and black glass inset behind a thin bezel. `on` false (the
// signer, which draws its own body) leaves the children as they are.
export function PhoneBody({ id, on, children }: { id: number; on: boolean; children: React.ReactNode }) {
  if (!on) return <>{children}</>;
  return <View style={{ flex: 1, borderRadius: 58, padding: 4, backgroundColor: '#16161a',
    boxShadow: [
      'inset 0 0 0 1.5px rgba(255,255,255,.2)', // the machined edge
      'inset 0 2px 1px -1px rgba(255,255,255,.3)', // its highlight along the top
      'inset 0 -3px 4px rgba(0,0,0,.45)', // and its shade along the bottom
      '0 30px 34px rgba(0,0,0,.55)', '0 8px 10px rgba(0,0,0,.4)',
    ].join(', ') } as object}>
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 58, overflow: 'hidden' }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={`phone-metal-${id}`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#26262c"/><Stop offset="0.5" stopColor="#17171b"/><Stop offset="1" stopColor="#0f0f12"/>
          </LinearGradient>
          <RadialGradient id={`phone-glare-${id}`} cx="22%" cy="6%" r="70%">
            <Stop offset="0" stopColor="#fff" stopOpacity={.06}/><Stop offset="0.6" stopColor="#fff" stopOpacity={0}/>
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#phone-metal-${id})`}/>
        <Rect width="100%" height="100%" fill={`url(#phone-glare-${id})`}/>
      </Svg>
    </View>
    {/* The glass: black, with a faint edge where it meets the bezel. What is on it is cut out by a
        clip path as well as rounded, which makes it the whole of what a blur inside it can see:
        without that, the blur under the app's top bar reached the body past the rounded corners
        and darkened them. The edge is drawn outside the glass, so it is on a layer of its own. */}
    <View style={{ flex: 1, borderRadius: 54, backgroundColor: '#000', boxShadow: '0 0 0 1px rgba(0,0,0,.9), 0 0 0 1.5px rgba(255,255,255,.05)' } as object}>
      <View style={{ flex: 1, borderRadius: 54, overflow: 'hidden', ...({ clipPath: 'inset(0 round 54px)' } as object) }}>{children}</View>
    </View>
  </View>;
}
