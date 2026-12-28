// Conventional imaging with one effective receive channel. The shim example
// assumes a region of off-resonance severe enough to cause signal loss.
export function scan(missing = null) {
  const signal = !["magnet", "transmit", "receive"].includes(missing);
  const encoded = signal && missing !== "gradients";
  const image = encoded && missing !== "computer"
    ? (missing === "shim" ? "uneven" : "reference") : null;
  return { signal, encoded, image };
}

// Schematic echo magnitude over a normalized readout window, not a pulse sequence model.
export function echoEnvelope(t) {
  return Math.exp(-0.5 * ((t - 0.5) / 0.13) ** 2);
}
