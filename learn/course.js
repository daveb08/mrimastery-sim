/*
 * From Proton to Pixel: the course outline (25 lessons in five parts). learn/index.html is written from this list and
 * learn/course.test.js keeps the two in step. A lesson is live when it has a `url` (relative to learn/); the others are
 * planned. `uses` names the simulator or visual the lesson is built on.
 */
export const PARTS = [
  { title: "The big picture", lessons: [
    { n: 1, title: "The MRI image", url: "lesson-1/", ask: "Switch among T1, T2 and FLAIR. What changes when the anatomy stays fixed?", uses: "Head Phantom" },
    { n: 2, title: "Inside an MRI scanner", url: "lesson-2/", ask: "Identify the main magnet, gradient coils and RF coils. What does each contribute?", uses: "Scanner cross-section" },
    { n: 3, title: "Why hydrogen?", url: "lesson-3/", ask: "How do proton density and signal decay affect the strength of the MRI signal?", uses: "Signal decay curves" },
  ] },
  { title: "The origin of the MRI signal", lessons: [
    { n: 4, title: "Nuclear spin and magnetic moments", url: "lesson-4/", ask: "What makes a proton respond to a magnetic field? Compare the nuclei in water.", uses: "Proton and water models" },
    { n: 5, title: "Equilibrium magnetization", url: "lesson-5/", ask: "How does a stronger magnetic field change the net magnetization?", uses: "Magnetic moment model" },
    { n: 6, title: "Precession and resonance", ask: "Change the main field and predict how the proton precession frequency changes.", uses: "Bloch Simulator" },
    { n: 7, title: "RF excitation", ask: "Compare 30° and 90° pulses. Is the initial transverse signal one third as large?", uses: "Coil Fields and Bloch Simulator" },
    { n: 8, title: "Relaxation", ask: "Separate T1 recovery from T2 decay. Add frequency spread to explore T2* and the FID.", uses: "Bloch Simulator" },
    { n: 9, title: "The spin echo", ask: "Apply a 180° pulse. What refocuses at the echo, and what signal loss remains?", uses: "Bloch Simulator" },
    { n: 10, title: "Signal detection", ask: "Follow changing magnetic flux through a receive coil to an induced voltage.", uses: "New visualization" },
    { n: 11, title: "Fourier fundamentals in one dimension", ask: "Combine two tones. Recover their frequencies and explore amplitude and phase.", uses: "Signal Processing" },
  ] },
  { title: "Determining where the signal originates", lessons: [
    { n: 12, title: "Magnetic field gradients", ask: "Move two water samples along a gradient. Relate field strength and frequency to position.", uses: "New visualization" },
    { n: 13, title: "Slice selection", ask: "Change the RF bandwidth or gradient strength. Predict the thickness of the excited slice.", uses: "Signal Processing" },
    { n: 14, title: "Frequency encoding", ask: "Acquire both samples together. Use their spectral peaks to locate them along one axis.", uses: "New experiment" },
    { n: 15, title: "Phase encoding", ask: "Apply a brief gradient on the second axis. Which phase differences remain after it ends?", uses: "New experiment" },
    { n: 16, title: "The pulse sequence", ask: "Trace excitation, refocusing, gradients and sampling on one shared timeline.", uses: "K-space Explorer" },
  ] },
  { title: "Constructing the image", lessons: [
    { n: 17, title: "Sampling the MRI signal", ask: "Sample a waveform at different rates. When can two frequencies look identical?", uses: "Signal Processing" },
    { n: 18, title: "K-space and the 2D Fourier transform", ask: "Connect a point in k-space to a spatial pattern extending across the image.", uses: "Signal Processing and K-space Explorer" },
    { n: 19, title: "Filling k-space", ask: "Follow gradient area and acquisition windows. Which parts of the trajectory supply data?", uses: "K-space Explorer" },
    { n: 20, title: "Image reconstruction", ask: "Reconstruct the reference slice. What appears first as more central lines arrive?", uses: "K-space Explorer" },
  ] },
  { title: "Controlling the image", lessons: [
    { n: 21, title: "Tissue contrast", ask: "Compare white matter, gray matter and fluid in the same slice. Which looks brightest?", uses: "Head Phantom" },
    { n: 22, title: "T1, T2 and proton density weighting", ask: "Vary repetition time and echo time. Predict how the relative tissue intensities change.", uses: "Contrast Simulator" },
    { n: 23, title: "Spatial resolution", ask: "Change field of view and matrix size. Compare pixel dimensions and visible detail.", uses: "K-space Explorer and Contrast Simulator" },
    { n: 24, title: "Signal, noise and scan time", ask: "Pin a baseline. Can white matter signal-to-noise rise while contrast-to-noise falls?", uses: "Contrast Simulator" },
    { n: 25, title: "Your first MRI examination", ask: "Reproduce the opening brain image in simulation. Justify the settings and trade-offs.", uses: "Contrast Simulator" },
  ] },
];

export const LESSONS = PARTS.flatMap((p) => p.lessons);
/** The published lessons, in order. */
export const LIVE = LESSONS.filter((l) => l.url);
