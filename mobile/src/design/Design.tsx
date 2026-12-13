// The design page: a storyboard of the app, drawn by the app. Every phone here is `AnzenApp`
// itself with a made-up wallet behind it (fixtures.ts), taken to its screen by pressing the
// app's own controls (stories.ts). A change to a component shows on every phone that uses it, so
// there is no second drawing of any screen to keep in step.
//
// Browser only: it finds what to press in the page, as a person would by its label.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text } from '../ui/Text';
import AnzenApp from '../AnzenApp';
import { LandscapePace, drawIcon } from '../ui/Landscape';
import { Pace, fixtureSigner, fixtureTransport } from './fixtures';
import { Step, Story, chapters, live } from './stories';

// A phone at iPhone size: a 390 by 844 point screen in an 11 point body.
const SCREEN_WIDE = 390, SCREEN_TALL = 844, BODY = 11, WIDE = SCREEN_WIDE + BODY * 2, TALL = SCREEN_TALL + BODY * 2;
// The page around the phones: black, as an app store page is, so the screens carry the colour.
const ink = { page: '#050506', text: '#fff', soft: 'rgba(255,255,255,.66)', quiet: 'rgba(255,255,255,.62)', faint: 'rgba(255,255,255,.58)', line: 'rgba(255,255,255,.12)' };
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// What is labelled so, on screen and not behind a sheet: the app hides from assistive
// technology what a sheet covers, which is also what a person can no longer press.
const reachable = (element: HTMLElement) => element.getAttribute('aria-disabled') !== 'true' && !element.closest('[aria-hidden="true"]') && element.getClientRects().length > 0;
const labelled = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[aria-label]')].filter(reachable);
const find = (root: HTMLElement, label: string) => labelled(root).find(element => element.getAttribute('aria-label') === label);
// Waits by the clock, not by a count of looks: a page drawing forty phones at once is slow to
// reach some of them, and a story that gave up early would stop on the wrong screen.
async function waitFor(root: HTMLElement, label: string, alive: () => boolean, within = 20_000) {
  for (const until = Date.now() + within; Date.now() < until && alive();) {
    const found = find(root, label);
    if (found) return found;
    await pause(16);
  }
}
// Does what a story says, one step after another, waiting for each control to be there.
async function play(root: HTMLElement, steps: Step[], alive: () => boolean) {
  for (const step of steps) {
    const label = 'press' in step ? step.press : 'place' in step ? step.place : 'until' in step ? step.until : step.into;
    let element = await waitFor(root, label, alive);
    if (!element || !alive()) return;
    if ('until' in step) continue;
    // A button that has only just become pressable does not answer yet: the page shows it enabled
    // a moment before the app has taken that in, and a press in between is lost. So a press waits
    // a beat, as a finger would, and goes to whatever is labelled so by then.
    if (!('type' in step)) { await pause(60); element = await waitFor(root, label, alive); if (!element || !alive()) return; }
    if ('type' in step) {
      const field = element as HTMLInputElement | HTMLTextAreaElement;
      const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, step.type);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    } else element.click();
    await pause(30);
  }
}

// When a phone starts being drawn. Thirty wallets starting at once would stall the page, so they
// start one after another down the page, a few to the second, and one that is scrolled to before
// its turn starts then. Once drawn a phone stays: scrolling back never finds it starting again.
// (A landscape off the screen stops painting, so the ones out of sight cost next to nothing.)
const Turn = React.createContext(0);
function useStarted(ref: React.RefObject<View | null>, order: number) {
  const turn = React.useContext(Turn);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = ref.current as unknown as HTMLElement | null;
    if (!node || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const arriving = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setNear(true); arriving.disconnect(); } }, { rootMargin: '900px' });
    arriving.observe(node);
    return () => arriving.disconnect();
  }, []);
  const [started, setStarted] = useState(false);
  useEffect(() => { if (near || order < turn) setStarted(true); }, [near, order < turn]);
  return started;
}

// One phone. Its story is played out of sight with nothing made to wait: the made-up wallet
// answers at once and the landscape takes its shape at once. The phone is shown a moment after
// its last press, once a sheet has had time to rise: nobody watches it get there.
// `always` is the phone at the head of the page, which is shown from the start and locks its
// vault every time it is left, so that there is always an unlocking to watch. `motion` is its
// landscape's pace, for the page's slow motion.
function Phone({ story, scale, order, always = false, onRoot, motion }: { story: Story; scale: number; order: number; always?: boolean; onRoot?: (root: HTMLElement | null) => void; motion?: { slow: number } }) {
  const frame = useRef<View>(null), near = useStarted(frame, order);
  const [shown, setShown] = useState(false);
  // A wallet of its own each time it is drawn, so it starts where its story starts.
  const pace = useMemo<Pace>(() => ({ quick: !always }), [near]);
  const transport = useMemo(() => fixtureTransport(story.world, pace), [near]);
  const signer = useMemo(() => fixtureSigner(story.signer, pace), [near]);
  const own = useMemo(() => ({ slow: .001 }), []), landscape = motion ?? own;
  useEffect(() => {
    setShown(false);
    if (!near) return;
    const root = frame.current as unknown as HTMLElement;
    let alive = true;
    void (async () => {
      if (story.steps?.length) await play(root, story.steps, () => alive);
      // Long enough for the app to have opened, and for a sheet to have risen.
      await pause(always ? 0 : 380);
      pace.quick = false; own.slow = 1;
      if (alive) setShown(true);
    })();
    return () => { alive = false; };
  }, [near]);
  useEffect(() => { onRoot?.(frame.current as unknown as HTMLElement); return () => onRoot?.(null); }, []);
  return <View ref={frame} testID="design-phone" style={{ width: WIDE * scale, height: TALL * scale }}>
    <View style={{ width: WIDE, height: TALL, padding: BODY, borderRadius: 66, backgroundColor: '#0A0A0B', transform: [{ scale }],
      ...({ transformOrigin: '0 0', boxShadow: 'inset 0 0 0 1px #3A3A3E, 0 0 0 1px #000, 0 50px 90px -30px rgba(0,0,0,.9)' } as object) }}>
      {/* The screen is cut out by a clip path as well as rounded: that makes it the whole of what a
          blur inside it can see. Without it, the blur under the app's top bar reached the black of
          the phone's body past the rounded corners and darkened them. */}
      <View style={{ flex: 1, borderRadius: 56, overflow: 'hidden', backgroundColor: '#000', ...({ clipPath: 'inset(0 round 56px)' } as object) }}>
        {near && <View pointerEvents={shown ? 'auto' : 'none'} style={{ flex: 1, opacity: shown ? 1 : 0, ...({ transitionProperty: 'opacity', transitionDuration: '260ms' } as object) }}>
          <LandscapePace.Provider value={landscape}>
            <AnzenApp transport={transport} network="signet" incoming={null} dismissIncoming={() => {}} deliver={() => 'completed'}
              tap={signer} authenticate={async () => !story.stranger} price={100_000} vaultGraceMs={always ? 0 : undefined}/>
          </LandscapePace.Provider>
        </View>}
      </View>
    </View>
  </View>;
}

function Figure({ story, scale, order }: { story: Story; scale: number; order: number }) {
  return <View testID="design-figure" style={{ width: WIDE * scale }}>
    <Phone story={story} scale={scale} order={order}/>
    <Text testID="design-title" style={{ color: ink.text, fontSize: 16, fontWeight: '600', letterSpacing: -.16, marginTop: 20 }}>{story.title}</Text>
    <Text style={{ color: ink.faint, fontSize: 14, lineHeight: 21, marginTop: 2 }}>{story.about}</Text>
  </View>;
}

// The places the phone at the head of the page can be, read from what it is showing.
type Place = 'wallet' | 'locked' | 'open' | 'settings';
function placeOf(root: HTMLElement): Place | null {
  if (find(root, 'Back to wallet')) return 'settings';
  const vault = find(root, 'Vault');
  if (!vault) return null;
  if (vault.getAttribute('aria-selected') !== 'true') return 'wallet';
  return find(root, 'Unlock vault') ? 'locked' : find(root, 'Take out') ? 'open' : null;
}
// Takes it there by its own controls: out of any sheet or page first, then by the switch.
async function go(root: HTMLElement, place: Place) {
  if (place === 'settings' && placeOf(root) === 'settings') return;
  for (let count = 0; count < 4; count++) {
    const leave = labelled(root).find(element => /^(Close |Back to )/.test(element.getAttribute('aria-label')!));
    if (!leave) break;
    leave.click(); await pause(380);
  }
  const press = async (label: string) => (await waitFor(root, label, () => true, 1_000))?.click();
  const now = placeOf(root);
  // Settings here is the wallet's own page, opened from the wallet.
  if (place === 'settings') { if (now !== 'wallet') { await press('Wallet'); await pause(260); } await press('Settings'); return; }
  if (place === 'wallet') { if (now !== 'wallet') await press('Wallet'); return; }
  if (now === 'open' && place === 'locked') { await press('Wallet'); await pause(260); }
  if (placeOf(root) === 'wallet') await press('Vault');
  if (place === 'open') await press('Unlock vault');
}

const h2 = (narrow: boolean) => ({ color: ink.text, fontSize: narrow ? 34 : 44, lineHeight: narrow ? 36 : 46, letterSpacing: narrow ? -1.3 : -1.76, fontWeight: '700' as const });

function Demo({ narrow, scale }: { narrow: boolean; scale: number }) {
  const root = useRef<HTMLElement | null>(null), landscape = useMemo(() => ({ slow: 1 }), []);
  const [place, setPlace] = useState<Place | null>('wallet'), [slow, setSlow] = useState(false), [playing, setPlaying] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => { if (root.current) setPlace(placeOf(root.current)); }, 200);
    return () => clearInterval(timer);
  }, []);
  // Playing through goes round the three views until it is stopped, starting from the one
  // after where the phone is: wallet, locked, open, and back to the wallet, which is the only
  // way the app has of locking a vault. Each run has a number, so one that was stopped, or
  // replaced by another, does nothing more when its wait ends.
  const run = useRef(0);
  const stop = () => { run.current++; setPlaying(false); };
  useEffect(() => () => { run.current++; }, []);
  const show = (next: Place) => { stop(); if (root.current) void go(root.current, next); };
  const playThrough = async () => {
    if (playing) { stop(); return; }
    const mine = ++run.current, round: Place[] = ['wallet', 'locked', 'open'];
    setPlaying(true);
    for (let next = round.indexOf((root.current && placeOf(root.current)) || 'wallet') + 1; run.current === mine && root.current; next++) {
      await go(root.current, round[next % round.length]);
      // Long enough to watch the landscape arrive, and to look at where it has arrived.
      await pause((landscape.slow > 1 ? 4000 : 1100) + 1600);
    }
  };
  const places: [Place, string][] = [['wallet', 'Wallet'], ['locked', 'Vault, locked'], ['open', 'Vault, open'], ['settings', 'Settings']];
  return <View style={{ flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'flex-start' : 'center', gap: narrow ? 40 : 80, paddingTop: 16, paddingBottom: 96 }}>
    <Phone story={live} scale={scale} order={0} always motion={landscape} onRoot={node => { root.current = node; }}/>
    <View style={{ flex: narrow ? undefined : 1, minWidth: 0 }}>
      <Text accessibilityRole="header" aria-level={2} style={h2(narrow)}>See it move</Text>
      <Text style={{ color: ink.soft, fontSize: 18, lineHeight: 27, marginTop: 14, maxWidth: 540 }}>The phone is live. Tap the shield in the switch at the top left, or drag sideways across the landscape and the hills rise under your finger. Then tap Unlock vault, or use the buttons here. Tap the pill under the balance for a short explanation of what you are looking at. The content changes at once, as any screen would, and the landscape takes about a second to follow behind it.</Text>
      <View role="group" aria-label="Show a view" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 28 }}>
        {places.map(([key, title]) => <Pressable key={key} accessibilityRole="button" aria-pressed={place === key} onPress={() => show(key)}
          style={state => ({ height: 46, paddingHorizontal: 20, borderRadius: 23, justifyContent: 'center', backgroundColor: place === key ? '#fff' : (state as { hovered?: boolean }).hovered ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.1)' })}>
          <Text style={{ color: place === key ? '#000' : '#fff', fontSize: 15.5, fontWeight: '600', letterSpacing: -.15 }}>{title}</Text>
        </Pressable>)}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22, marginTop: 16 }}>
        <Pressable accessibilityRole="button" onPress={() => void playThrough()}
          style={{ height: 40, minWidth: 116, paddingHorizontal: 16, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,.3)' }}>
          <Text style={{ color: '#fff', fontSize: 14.5, fontWeight: '600' }}>{playing ? 'Stop' : 'Play through'}</Text>
        </Pressable>
        <Pressable accessibilityRole="checkbox" aria-checked={slow} onPress={() => { landscape.slow = slow ? 1 : 4; setSlow(!slow); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: slow ? '#9CFFD8' : 'rgba(255,255,255,.5)', backgroundColor: slow ? '#9CFFD8' : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
            {slow && <Text style={{ color: '#000', fontSize: 12, fontWeight: '800', lineHeight: 14 }}>✓</Text>}
          </View>
          <Text style={{ color: ink.soft, fontSize: 15 }}>Slow motion</Text>
        </Pressable>
      </View>
      <View style={{ marginTop: 34, maxWidth: 510 }}>
        {[['Wallet to vault', 'The dawn drains to night, the stars come out, and the hills rise into the peak.'],
          ['Unlocking', 'Face ID checks, the stars fade, the aurora unfurls and the grey peak takes its colour.'],
          ['Leaving', 'Back to the wallet, and the vault has locked itself. This phone asks every time; the app lets you back in without asking for five minutes.']].map(([title, about]) =>
          <View key={title} style={{ paddingVertical: 14, borderTopWidth: 1, borderTopColor: ink.line }}>
            <Text style={{ color: ink.text, fontSize: 15, lineHeight: 22.5, fontWeight: '600' }}>{title}</Text>
            <Text style={{ color: ink.quiet, fontSize: 15, lineHeight: 22.5 }}>{about}</Text>
          </View>)}
      </View>
    </View>
  </View>;
}

// The icon the app ships with: the file itself, so what is shown here is what a phone shows.
const icon = require('../../assets/icon.png');
const appIconEdge = { backgroundColor: '#000', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.16), 0 30px 50px -24px #000' } as object;
function Mark({ title, about, children }: { title: string; about: string; children: React.ReactNode }) {
  return <View style={{ width: 300 }}>
    {children}
    <Text style={{ color: ink.text, fontSize: 16, fontWeight: '600', marginTop: 20 }}>{title}</Text>
    <Text style={{ color: ink.faint, fontSize: 14, lineHeight: 21, marginTop: 2 }}>{about}</Text>
  </View>;
}
// For `scripts/make-icon.mjs`, which writes that file: the icon as the app's landscape draws it,
// at any size, as a PNG. The page is where that code runs, so the page is asked for it.
if (typeof window !== 'undefined') (window as unknown as { anzenIcon?: (size: number) => string }).anzenIcon = size => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  drawIcon(canvas);
  return canvas.toDataURL('image/png');
};

const quiet = (event: Event) => event.stopImmediatePropagation();
const total = 1 + chapters.reduce((count, chapter) => count + chapter.stories.length, 0);

export default function Design() {
  const { width } = useWindowDimensions();
  // The app puts a vault away, and covers itself, when it is no longer in front: on a phone,
  // when it is put down. Here that would undo every story each time the page lost the window, so
  // the phones on this page are not told. Set up before any of them is drawn, so it is heard first.
  useState(() => {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', quiet, true);
  });
  useEffect(() => {
    // A sheet that opens puts the cursor in its first field, and a browser scrolls to whatever
    // takes the cursor: with stories playing off the screen, the page would jump to them.
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) { focus.call(this, { ...options, preventScroll: true }); };
    return () => { document.removeEventListener('visibilitychange', quiet, true); HTMLElement.prototype.focus = focus; };
  }, []);
  // Whose turn it is to start: see `useStarted`.
  const [turn, setTurn] = useState(1);
  useEffect(() => {
    const timer = setInterval(() => setTurn(count => { if (count > total) clearInterval(timer); return count + 1; }), 120);
    return () => clearInterval(timer);
  }, []);
  const narrow = width < 1000, gutter = narrow ? 20 : 48;
  // Shown at four fifths, and the live one a little larger; smaller only where the window is.
  const fit = (most: number) => Math.min(most, (width - gutter * 2) / WIDE);
  const lede = { color: ink.soft, fontSize: 18, lineHeight: 27, maxWidth: 648 };
  let order = 1;
  return <Turn.Provider value={turn}><ScrollView style={{ flex: 1, backgroundColor: ink.page }} contentContainerStyle={{ alignItems: 'center' }}>
    <View style={{ width: '100%', maxWidth: 1500, paddingHorizontal: gutter }}>
      <View style={{ flexDirection: narrow ? 'column' : 'row', gap: narrow ? 36 : 64, paddingTop: narrow ? 56 : 84, paddingBottom: 40 }}>
        <View style={{ flex: narrow ? undefined : 5 }}>
          <Text accessibilityRole="header" style={{ color: ink.text, fontSize: narrow ? 42 : 60, lineHeight: narrow ? 42 : 60, letterSpacing: narrow ? -1.7 : -2.4, fontWeight: '700' }}>The Anzen design</Text>
        </View>
        <View style={{ flex: narrow ? undefined : 6 }}>
          <Text style={{ color: ink.quiet, fontSize: 19, lineHeight: 28.5, maxWidth: 570 }}>No tab bar. The main actions sit along the bottom and the lists have the room a row of buttons would take. The landscape is one thing that changes shape and light behind the content as you move. Every phone on this page is the app itself, holding a made-up wallet, so what is here is what ships. Below the main views are the flows end to end: first run, receive, send, setting up the vault, setting its rules and taking from it.</Text>
        </View>
      </View>

      <Demo narrow={narrow} scale={fit(.92)}/>

      {chapters.map(chapter => <View key={chapter.title} style={{ paddingTop: 72, borderTopWidth: 1, borderTopColor: ink.line }}>
        <Text accessibilityRole="header" aria-level={2} style={[h2(narrow), { marginBottom: 12 }]}>{chapter.title}</Text>
        <Text style={[lede, { marginBottom: 48 }]}>{chapter.about}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 28, rowGap: 64, paddingBottom: 72 }}>
          {chapter.stories.map(story => <Figure key={story.title} story={story} scale={fit(.8)} order={order++}/>)}
        </View>
      </View>)}

      <View style={{ paddingTop: 72, borderTopWidth: 1, borderTopColor: ink.line }}>
        <Text accessibilityRole="header" aria-level={2} style={[h2(narrow), { marginBottom: 48 }]}>Logo and app icon</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 64, rowGap: 56, paddingBottom: 72 }}>
          <Mark title="App icon" about="The wallet screen’s own sky and hills, cropped square: the gradient, the low sun on the right, and the dotted hills running off the bottom edge.">
            <Image accessibilityLabel="App icon" source={icon} style={{ width: 230, height: 230, borderRadius: 52, ...appIconEdge }}/>
          </Mark>
          <Mark title="On a home screen" about="The same picture at 60 points, between two others, as it sits on a phone.">
            <View style={{ height: 230, borderRadius: 34, paddingTop: 30, flexDirection: 'row', justifyContent: 'center', gap: 26, ...({ backgroundImage: 'radial-gradient(120% 90% at 20% 0%, #3B2A6B, transparent 60%), radial-gradient(120% 90% at 100% 100%, #0F4A3E, transparent 60%)', backgroundColor: '#15131F' } as object) }}>
              {[false, true, false].map((ours, index) => <View key={index} style={{ width: 60, alignItems: 'center', gap: 7 }}>
                {ours ? <Image accessibilityLabel="App icon on a home screen" source={icon} style={{ width: 60, height: 60, borderRadius: 13.5, ...appIconEdge }}/> : <View style={{ width: 60, height: 60, borderRadius: 13.5, backgroundColor: 'rgba(255,255,255,.14)' }}/>}
                {ours ? <Text style={{ color: '#fff', fontSize: 12, fontWeight: '500', lineHeight: 14, marginTop: -3 }}>Anzen</Text> : <View style={{ width: 38, height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,.2)' }}/>}
              </View>)}
            </View>
          </Mark>
          <Mark title="Logo" about="The name on its own, lowercase and heavy, with no symbol beside it.">
            <View style={{ height: 230, borderRadius: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000', ...({ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.14)' } as object) }}>
              <Text style={{ color: ink.text, fontSize: 60, lineHeight: 60, fontWeight: '800', letterSpacing: -3.3, marginTop: -8 }}>anzen</Text>
            </View>
          </Mark>
        </View>
      </View>

      <View style={{ paddingTop: 40, paddingBottom: 110, borderTopWidth: 1, borderTopColor: ink.line }}>
        <Text style={{ color: ink.quiet, fontSize: 16, lineHeight: 24, maxWidth: 736 }}>The wallets are made up: a vault of ₿2.1000 with ₿0.0500 a month and ₿0.2500 of emergency access, at $100,000 to the bitcoin. Each phone works from where its story leaves it. Reload the page to start them all again.</Text>
      </View>
    </View>
  </ScrollView></Turn.Provider>;
}
