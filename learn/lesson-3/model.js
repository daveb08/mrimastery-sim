/*
 * Lesson 3, Why Hydrogen? The numbers and the sentences that depend on them; no page access, tested in model.test.js.
 * Samples A and B hold up to 20 equal-sized groups of protons and each group gives one signal unit just after
 * excitation. Decay is illustrative: S(t) = S0 x 2^(-t / h), with A halving every 100 ms and B every 50 ms. These are
 * example half-times, not T2 values.
 */
export const HALF_MS = { A: 100, B: 50 };

/** Measured signal of n groups when p percent of the initial signal is left at readout. */
export function signal(n, p) { return n * p / 100; }

/** "5 units", "1 unit", "8.7 units": one decimal at most. */
export function units(s) { return Number(s.toFixed(1)) + (s === 1 ? " unit" : " units"); }

/** Starting signal: 20 units each, except in the challenge (mode 2), where A has 10 groups. */
export function startUnits(letter, mode) { return mode === 2 && letter === "A" ? 10 : 20; }

/** Length of the time axis in ms: 150 in the challenge, 100 otherwise. */
export function limit(mode) { return mode === 2 ? 150 : 100; }

/** Signal of sample A or B at t ms after excitation. */
export function amplitude(letter, t, mode) { return startUnits(letter, mode) * 2 ** (-t / HALF_MS[letter]); }

/** Experiment 1: what B's group count n (of 20) means for its initial signal. */
export function densityMessage(n) {
  return n === 10 ? "B has half the proton density of A, so its initial signal is half as strong."
    : n === 20 ? "Both samples have equal proton density and the same initial signal."
    : n === 0 ? "Without protons, B produces no initial signal."
    : "B has " + (20 - n) + " fewer groups than A. Each group contributes one initial signal unit.";
}

/** Experiment 2: the two decay curves at t ms. */
export function decayMessage(t) {
  return t === 0 ? "At 0 ms, both signals are equal. Which one will fade faster?"
    : t === 100 ? "After 100 ms, A gives 10 units and B gives 5. Both still have 20 groups. B looks weaker because its signal faded faster."
    : "B’s signal falls faster than A’s. Each sample still has 20 proton groups.";
}

/** Experiment 3 (the challenge): A with 10 groups and B with 20 meet at 100 ms. */
export function matchMessage(t) {
  return t === 0 ? "B starts with twice A’s signal. Move forward in time and watch the gap between the curves."
    : t === 100 ? "Match at 100 ms! A retains 50% of 10 units and B retains 25% of 20 units. Both give 5 units despite their different proton densities. Try +5 ms."
    : t < 100 ? "B is still stronger. Move forward in time until the curves meet."
    : "A is now stronger even with half as many groups. B’s signal decays faster. Move back to find the match.";
}

/** Free exploration: B's n groups with p percent left, against A's 10 measured units. */
export function freeMessage(n, p) {
  const s = signal(n, p);
  const msg = n === 0 ? "Without protons, B produces no signal, whatever fraction would remain."
    : p === 0 ? "None of B’s initial signal is left at readout, so nothing is measured, however many protons B has."
    : s === 10 ? "Both measured signals are equal." : "B gives " + (s < 10 ? "less" : "more") + " signal than A.";
  return "B: " + n + " × " + p + "% = " + units(s) + ". " + msg;
}
