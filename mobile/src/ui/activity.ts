// When the person last touched the app or typed in it, for locking it after a while of neither.
// The root view reports touches; text fields report typing, which reaches no view as a touch.
let last = Date.now();

export function touched() { last = Date.now(); }
export function idleFor() { return Date.now() - last; }
