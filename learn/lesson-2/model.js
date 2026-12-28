// Conventional imaging with one effective receive channel. The shim example
// assumes a region of off-resonance severe enough to cause signal loss.
export function scan(missing = null) {
  const signal = !["magnet", "transmit", "receive"].includes(missing);
  const encoded = signal && missing !== "gradients";
  const image = encoded && missing !== "computer"
    ? (missing === "shim" ? "uneven" : "reference") : null;
  return { signal, encoded, image };
}
