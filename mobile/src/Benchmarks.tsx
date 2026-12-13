import React, { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text } from './ui/Text';
import { fonts, styles as s } from './theme';
import { Disc, Fine, Under, g } from './DarkSurfaces';
import { Section } from './Home';

// Vanity-search benchmarks, on the GPU and on the CPU. Rust runs them on fixed public inputs (the
// GPU one with the same ramp guard as the desktop benchmark); nothing here touches keys or
// wallet state.
export type BenchmarkEngine = 'gpu' | 'cpu';
export interface BenchmarkResult {
  engine: BenchmarkEngine;
  // The GPU's name, or how many CPU threads ran.
  device: string;
  attempts: number; seconds: number; rate: number;
  // GPU only: opening the GPU and building its table, and the dispatch size the ramp reached.
  setup_seconds?: number; batch?: number;
}
export interface BenchmarkRunner {
  run(engine: BenchmarkEngine, seconds: number): Promise<BenchmarkResult>;
}

const engines: { engine: BenchmarkEngine; name: string }[] = [
  { engine: 'gpu', name: 'GPU' },
  { engine: 'cpu', name: 'CPU' },
];
const durations = [5, 30, 60];
// "vault" after the address prefix: five bech32 characters, 2^25 tries on average.
const VAULT_TRIES = 2 ** 25;

const rate = (value: number) => value >= 1e6 ? `${(value / 1e6).toFixed(2)}M/s` : `${Math.round(value / 1e3)}k/s`;
const time = (seconds: number) => seconds < 90 ? `${seconds.toFixed(seconds < 10 ? 1 : 0)} s` : `${(seconds / 60).toFixed(1)} min`;
const details = (result: BenchmarkResult) => [
  `“vault” in ~${time(VAULT_TRIES / result.rate)} on average`,
  result.setup_seconds === undefined ? result.device : `setup ${time(result.setup_seconds)}`,
  result.batch === undefined ? undefined : `batch ${result.batch.toLocaleString('en-US')}`,
].filter(Boolean).join(' · ');

// Results survive leaving and reopening settings while the app runs.
const results = new Map<BenchmarkEngine, BenchmarkResult | { error: string }>();

export default function Benchmarks({ runner }: { runner: BenchmarkRunner }) {
  const [seconds, setSeconds] = useState(5);
  const [running, setRunning] = useState<BenchmarkEngine | null>(null);
  const [, refresh] = useState(0);
  async function run(engine: BenchmarkEngine) {
    setRunning(engine);
    try { results.set(engine, await runner.run(engine, seconds)); }
    catch (error) { results.set(engine, { error: error instanceof Error ? error.message : String(error) }); }
    refresh(value => value + 1);
    setRunning(null);
  }
  const gpu = results.get('gpu');
  const pill = (chosen: boolean, pressed: boolean) => ({ height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center' as const,
    backgroundColor: chosen ? '#fff' : 'rgba(255,255,255,.12)', opacity: running ? .5 : 1, transform: [{ scale: pressed ? .95 : 1 }] });
  return <Section testID="benchmarks" title="Vanity search benchmarks">
    {engines.map(({ engine, name }) => {
      const result = results.get(engine);
      return <View key={engine} testID={`benchmark-${engine}`} style={g.row}>
        <Disc icon="gauge"/>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={g.title}>{name}</Text>
          {result && 'error' in result ? <Text selectable style={[g.detail, { color: '#FF9D8A' }]}>{result.error}</Text>
            : <Text style={g.detail}>{result ? details(result) : 'Not run yet'}</Text>}
        </View>
        {running === engine ? <ActivityIndicator color="#fff"/>
          : result && 'rate' in result ? <Text testID={`benchmark-${engine}-rate`} style={{ color: '#fff', fontSize: 16.5, fontWeight: '500', fontFamily: fonts.number, fontVariant: ['tabular-nums'] }}>{rate(result.rate)}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={`Run the ${name} benchmark`} disabled={Boolean(running)} onPress={() => void run(engine)}
          style={({ pressed }) => pill(true, pressed)}>
          <Text style={{ color: '#000', fontSize: 14.5, fontWeight: '600' }}>Run</Text>
        </Pressable>
      </View>;
    })}
    {/* How long a run lasts. */}
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, paddingTop: 8, paddingBottom: 12 }}>
      <Text style={[g.detail, { flex: 1, marginTop: 0 }]}>Run for</Text>
      {durations.map(value => <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Run for ${value} seconds`} aria-selected={seconds === value}
        disabled={Boolean(running)} onPress={() => setSeconds(value)} style={({ pressed }) => pill(seconds === value, pressed)}>
        <Text style={{ color: seconds === value ? '#000' : '#fff', fontSize: 14, fontWeight: '500', fontFamily: fonts.number, fontVariant: ['tabular-nums'] }}>{value} s</Text>
      </Pressable>)}
    </View>
    <Under>
      <Fine>GPU runs warm up for a second first. Keep the app open: phones only run the GPU in the foreground.</Fine>
      {gpu && 'device' in gpu && <Text style={[s.footnote, { marginTop: 12, textAlign: 'left' }]}>{gpu.device}</Text>}
    </Under>
  </Section>;
}
