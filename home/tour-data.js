/*
 * Content shared by the home page and the guided-sessions page. MODS: the simulators, each with what it shows (d),
 * three things to try (try; every line names a control that exists on that simulator's page, so check them when a
 * page changes) and who it suits (good). The home page's simulator cards are written from MODS and
 * home/tour-data.test.js keeps the two in step. SESS: the guided sessions (predict, try, then reveal the answer);
 * `set` (flip in degrees, T1 and T2 in ms) sets up the Bloch bench on the sessions page.
 */

export const MODS = [
  { id: "bloch", n: "Bloch Simulator", u: "bloch/",
    d: "Watch the magnetization vector respond to RF pulses, off-resonance, T1 and T2. Spin echo and inversion recovery in 3D.",
    try: ["Apply a 90° pulse and watch Mxy decay while Mz recovers.", "Add off-resonance and watch the spins fan out.", "Run a spin echo and see the spins come back into phase."],
    good: "Everyone; it is the foundation for every other module." },
  { id: "signal", n: "Signal Processing", u: "signal/",
    d: "Fourier transforms, sampling and aliasing, and how RF pulse shape sets the slice profile.",
    try: ["Shorten a pulse and watch its spectrum widen.", "Lower the sampling rate until aliasing appears.", "Raise the time-bandwidth product and watch the slice profile sharpen."],
    good: "Residents, grad students and engineers." },
  { id: "coil", n: "Coil Fields & RF Excitation", u: "coil/",
    d: "Biot-Savart fields of loops and Helmholtz pairs, B1+ and flip-angle maps, and how coil geometry sets excitation.",
    try: ["Move away from a loop and watch the field fall off.", "Switch to a coaxial pair at d/R = 1 (a Helmholtz pair) and compare the uniformity.", "Look at the flip-angle map where B1+ is weak."],
    good: "Engineering and physics students." },
  { id: "tuning", n: "Coil Tuning & Matching", u: "tuning/", t: "Preview",
    d: "Tune and match a loop coil to the Larmor frequency on a live S11 plot and Smith chart, then watch a patient detune it and lower its Q.",
    try: ["Tune until the S11 dip sits at the Larmor frequency.", "Match until the point reaches the center of the Smith chart.", "Add a patient load and see what moves."],
    good: "Engineering students and anyone curious about RF hardware." },
  { id: "contrast", n: "MRI Contrast Simulator", u: "contrast/", t: "In progress",
    d: "Pick a sequence and field strength, then watch SNR, resolution and scan time trade off, with phantom images and pulse-sequence diagrams.",
    try: ["Switch between T1 and T2 weighting with TR and TE.", "Halve the voxel size and watch SNR and scan time.", "Change field strength and compare the images."],
    good: "Registry candidates and residents." },
  { id: "kspace", n: "K-space Explorer", u: "kspace/",
    d: "A pulse sequence built from real gradients, drawn to scale. Play it and watch each gradient move through k-space while the image builds up.",
    try: ["Step one TR at a time and follow each gradient.", "Switch the gradient heights to their true relative strength.", "Play it and watch the image sharpen as the outer lines fill in."],
    good: "Everyone who has wondered what k-space really is." },
  { id: "phantom", n: "Head Phantom", u: "phantom/", t: "Preview",
    d: "A 3D head with real anatomy (the Colin27 brain) in a three-plane viewer. See how it looks on T1, T2, PD and FLAIR.",
    try: ["Compare gray and white matter on T1 and T2.", "Find the ventricles on FLAIR.", "Turn on the example lesions and see which weightings show them."],
    good: "Registry candidates practising image appearance." },
];

export const SESS = [
 {id:"signal-origin",n:"Where the signal comes from",w:"Start here. Registry candidates and first-year students.",s:[
  {m:"bench",set:{flip:90,t1:780,t2:90},b:"Tip the magnetization",q:"Predict: right after a 90° pulse, how big is Mz, and how big is Mxy?",a:"Mz drops to zero and Mxy equals the full magnetization M0: the whole vector is tipped into the transverse plane. From there Mxy decays with T2 while Mz recovers with T1."},
  {m:"bench",set:{flip:30,t1:780,t2:90},b:"Small flip angles",q:"Predict: does a 30° pulse give one third of the signal of a 90° pulse?",a:"No, it gives half. Mxy = sin 30° = 0.5 of the 90° value, while Mz keeps cos 30° ≈ 0.87 of M0, so it recovers quickly. That is why fast gradient-echo sequences use small flip angles with short TR."},
  {m:"bench",set:{flip:90,t1:780,t2:90},b:"T1 recovery versus T2 decay",q:"Predict: in white matter, which is gone first, Mxy or the missing Mz?",a:"Mxy. With T2 ≈ 90 ms it is essentially gone after about 5 × T2 ≈ 450 ms, while Mz needs about 5 × T1 ≈ 4 s to recover fully. In tissue, T2 is always shorter than T1."},
  {m:"bloch",b:"Spin echo",q:"Predict: what does a 180° pulse do to spins that have fanned out?",a:"It flips their phases, so the faster spins end up behind and catch up. They come back into phase at the echo time, TE. The echo recovers the loss from static field differences (T2*), but not true T2 decay."}]},
 {id:"signal-image",n:"From signal to image",w:"Residents and grad students. Some Fourier background helps.",s:[
  {m:"signal",b:"The Fourier pair",q:"Predict: what does a narrow pulse look like in frequency?",a:"Wide. Time and frequency widths are inversely related: a short pulse spreads over a broad band of frequencies. A sinc-shaped RF pulse gives a nearly rectangular slice profile for the same reason."},
  {m:"signal",b:"Sampling and aliasing",q:"Predict: what happens when you sample below the Nyquist rate?",a:"Frequencies above half the sampling rate fold back and appear as lower frequencies. In an image, that is wrap-around: anatomy outside the field of view shows up on the opposite side."},
  {m:"kspace",b:"Gradients move you through k-space",q:"Predict: which gradient usually moves you along ky?",a:"The phase-encoding gradient. By convention ky is the phase-encode direction: each phase-encode step moves to a new ky line, and the readout (frequency-encoding) gradient sweeps along kx while the signal is sampled. The two directions can be swapped, for example to move wrap-around or flow artifacts. Position in k-space is the time integral of the gradient."},
  {m:"kspace",b:"Center versus edges",q:"Predict: which part of k-space holds contrast, and which holds edges?",a:"The center holds the low spatial frequencies: overall signal and image contrast. The edges hold the high spatial frequencies: fine detail and sharp edges. Fill only the center and the image is blurry but has the right contrast."}]},
 {id:"contrast",n:"Making contrast",w:"Registry candidates. Pairs well with exam review.",s:[
  {m:"bench",set:{flip:90,t1:4000,t2:2000},b:"Why CSF stays bright on T2",q:"Predict: at a long TE, which is brighter, CSF or white matter?",a:"CSF. Its T2 is about 2000 ms, so most of its Mxy is still there at a TE of about 100 ms, while white matter (T2 ≈ 90 ms) has lost most of its signal."},
  {m:"contrast",b:"TR and TE set the weighting",q:"Predict: what TR and TE give T1 weighting?",a:"Short TR and short TE. Short TR keeps tissues from fully recovering, so T1 differences show, and short TE keeps T2 out of it. T2 weighting is the opposite: long TR and long TE."},
  {m:"contrast",b:"SNR, resolution and scan time",q:"Predict: halve the slice thickness. What happens to SNR?",a:"It halves, because SNR is proportional to voxel volume. Getting it back by averaging takes four times the averages, since SNR grows only with the square root of the number of averages."},
  {m:"phantom",b:"Read the phantom",q:"Predict: on FLAIR, what happens to the ventricles?",a:"They go dark. FLAIR uses an inversion time that nulls the signal from CSF, so fluid is dark while T2-bright tissue stays bright."}]},
 {id:"hardware",n:"The hardware behind it",w:"Engineering and physics students.",s:[
  {m:"coil",b:"Fields of a loop",q:"Predict: how does B1 fall off along the axis of a loop coil?",a:"Quickly. On the axis, B ∝ a² / (a² + z²)^(3/2), so far from the loop it falls roughly as 1/z³. A rule of thumb is that a surface loop sees to a depth of about its radius."},
  {m:"coil",b:"B1+ and flip-angle maps",q:"Predict: why might the flip angle vary across a patient?",a:"The flip angle is proportional to the local B1+, and B1+ varies with coil geometry and, at high field, with wavelength effects in tissue. Where B1+ is weak, the same pulse tips the magnetization less."},
  {m:"tuning",b:"Tune and match",q:"Predict: where on the Smith chart is a perfectly matched coil?",a:"At the center: 50 Ω, no reflection. On the S11 plot that shows as a deep dip at the Larmor frequency."},
  {m:"tuning",b:"Patient loading",q:"Predict: what does a patient do to the coil's Q?",a:"Lowers it. The body adds loss, which broadens the resonance, and its dielectric loading shifts the tuning, so the coil needs retuning and rematching."}]}];
