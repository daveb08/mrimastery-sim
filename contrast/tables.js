// First generated from the original MRI_Simulator/app.py (now archived); edited by hand since the 2026-11-16 accuracy review.
// Changes made then:
//  - 3 T grey matter T2 is 110 ms (was 80, the same as white matter): Wansapura et al., JMRI 1999;9:531.
//  - White and grey matter T2* at 1.5, 3 and 7 T follow Peters et al., Magn Reson Imaging 2007;25:748 (the 3 T row held the
//    7 T values and the 1.5 T row the 3 T values). 4.7, 9.4 and 11.7 T are filled in with R2* linear in field strength.
//  - Protocol presets use a 240 mm field of view (was 400 mm). The STIR preset has no TI and no fat saturation: physics.js
//    sets its TI to the fat null for the field.
// Changes made 2026-11-29 (provisional: to be checked against the papers' own tables):
//  - CSF T2 at 7 T is 1050 ms (was 350): Spijkerman et al., MAGMA 2018;31:415 (ventricles; 2.03 s at 3 T). 4.7 T (1500) is
//    interpolated; 9.4 T (800) and 11.7 T (650) are extrapolated, not measured.
//  - Fat T2 falls only from 60 ms at 3 T to 50 ms at 11.7 T (was 60 to 22): subcutaneous fat T2 was measured nearly
//    unchanged between 3 T and 7 T (about 48 and 46 ms in the knee).
// Base tissue properties (PD, ADC, colour), the per-field-strength T1/T2/T2*, SNR scaling,
// maximum TR per field, and the teaching protocol presets.

export const TISSUES_BASE = {
  "WM": {
    "T1": 1084,
    "T2": 69,
    "T2s": 26,
    "PD": 0.7,
    "color": "#4472C4",
    "ADC": 0.0007
  },
  "GM": {
    "T1": 1820,
    "T2": 99,
    "T2s": 33,
    "PD": 0.82,
    "color": "#ED7D31",
    "ADC": 0.0008
  },
  "CSF": {
    "T1": 4163,
    "T2": 2000,
    "T2s": 500,
    "PD": 1.0,
    "color": "#A9D18E",
    "ADC": 0.003
  },
  "Fat": {
    "T1": 371,
    "T2": 133,
    "T2s": 17,
    "PD": 1.0,
    "color": "#FFD966",
    "ADC": 0.0005
  }
};

export const FIELD_STRENGTH_TISSUES = {
  "0.064T": {
    "WM": {
      "T1": 275,
      "T2": 92,
      "T2s": 92
    },
    "GM": {
      "T1": 327,
      "T2": 101,
      "T2s": 101
    },
    "CSF": {
      "T1": 4000,
      "T2": 1584,
      "T2s": 1584
    },
    "Fat": {
      "T1": 100,
      "T2": 90,
      "T2s": 90
    }
  },
  "0.5T": {
    "WM": {
      "T1": 400,
      "T2": 90,
      "T2s": 90
    },
    "GM": {
      "T1": 570,
      "T2": 100,
      "T2s": 100
    },
    "CSF": {
      "T1": 4000,
      "T2": 1800,
      "T2s": 1800
    },
    "Fat": {
      "T1": 180,
      "T2": 85,
      "T2s": 85
    }
  },
  "1.0T": {
    "WM": {
      "T1": 530,
      "T2": 88,
      "T2s": 78
    },
    "GM": {
      "T1": 800,
      "T2": 95,
      "T2s": 95
    },
    "CSF": {
      "T1": 4000,
      "T2": 2000,
      "T2s": 1500
    },
    "Fat": {
      "T1": 220,
      "T2": 80,
      "T2s": 51
    }
  },
  "1.5T": {
    "WM": {
      "T1": 650,
      "T2": 80,
      "T2s": 66
    },
    "GM": {
      "T1": 1200,
      "T2": 90,
      "T2s": 84
    },
    "CSF": {
      "T1": 4000,
      "T2": 2000,
      "T2s": 1000
    },
    "Fat": {
      "T1": 250,
      "T2": 70,
      "T2s": 34
    }
  },
  "3.0T": {
    "WM": {
      "T1": 832,
      "T2": 80,
      "T2s": 53
    },
    "GM": {
      "T1": 1331,
      "T2": 110,
      "T2s": 66
    },
    "CSF": {
      "T1": 4000,
      "T2": 2000,
      "T2s": 500
    },
    "Fat": {
      "T1": 365,
      "T2": 60,
      "T2s": 17
    }
  },
  "4.7T": {
    "WM": {
      "T1": 1050,
      "T2": 55,
      "T2s": 36
    },
    "GM": {
      "T1": 1750,
      "T2": 60,
      "T2s": 44
    },
    "CSF": {
      "T1": 4500,
      "T2": 1500,
      "T2s": 319
    },
    "Fat": {
      "T1": 400,
      "T2": 58,
      "T2s": 11
    }
  },
  "7.0T": {
    "WM": {
      "T1": 1126,
      "T2": 45,
      "T2s": 27
    },
    "GM": {
      "T1": 1939,
      "T2": 50,
      "T2s": 33
    },
    "CSF": {
      "T1": 4500,
      "T2": 1050,
      "T2s": 214
    },
    "Fat": {
      "T1": 500,
      "T2": 55,
      "T2s": 7
    }
  },
  "9.4T": {
    "WM": {
      "T1": 1280,
      "T2": 35,
      "T2s": 21
    },
    "GM": {
      "T1": 2200,
      "T2": 40,
      "T2s": 26
    },
    "CSF": {
      "T1": 4500,
      "T2": 800,
      "T2s": 160
    },
    "Fat": {
      "T1": 550,
      "T2": 52,
      "T2s": 5
    }
  },
  "11.7T": {
    "WM": {
      "T1": 1420,
      "T2": 28,
      "T2s": 18
    },
    "GM": {
      "T1": 2450,
      "T2": 32,
      "T2s": 22
    },
    "CSF": {
      "T1": 4500,
      "T2": 650,
      "T2s": 128
    },
    "Fat": {
      "T1": 600,
      "T2": 50,
      "T2s": 4
    }
  }
};

export const FIELD_SNR_SCALE = {
  "0.064T": 0.021,
  "0.5T": 0.167,
  "1.0T": 0.333,
  "1.5T": 0.5,
  "3.0T": 1.0,
  "4.7T": 1.567,
  "7.0T": 2.333,
  "9.4T": 3.133,
  "11.7T": 3.9
};

export const TR_MAX_BY_FIELD = {
  "0.064T": 1000,
  "0.5T": 2000,
  "1.0T": 3000,
  "1.5T": 4000,
  "3.0T": 6000,
  "4.7T": 8000,
  "7.0T": 10000,
  "9.4T": 12000,
  "11.7T": 15000
};

export const PROTOCOL_PRESETS = {
  "Custom": {},
  "T1 FSE brain": {
    "seq": "FSE",
    "TR": 600,
    "TE": 15,
    "ETL": 4,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 256,
    "phase_matrix": 256,
    "slice_mm": 5,
    "NEX": 1,
    "BW": 200,
    "pf_label": "8/8 (Full)"
  },
  "T2 FSE brain": {
    "seq": "FSE",
    "TR": 4000,
    "TE": 100,
    "ETL": 16,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 320,
    "phase_matrix": 256,
    "slice_mm": 5,
    "NEX": 1,
    "BW": 200,
    "pf_label": "8/8 (Full)"
  },
  "FLAIR brain": {
    "seq": "FLAIR",
    "TR": 9000,
    "TE": 90,
    "TI": 2500,
    "ETL": 16,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 256,
    "phase_matrix": 256,
    "slice_mm": 5,
    "NEX": 1,
    "BW": 200
  },
  "STIR fat suppression": {
    "seq": "STIR",
    "TR": 3000,
    "TE": 60,
    "ETL": 8,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 256,
    "phase_matrix": 224,
    "slice_mm": 5,
    "NEX": 1,
    "BW": 200
  },
  "GRE T2*": {
    "seq": "GRE",
    "TR": 700,
    "TE": 25,
    "FA": 25,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 256,
    "phase_matrix": 192,
    "slice_mm": 5,
    "NEX": 1,
    "BW": 200,
    "pf_label": "8/8 (Full)"
  },
  "DWI b1000": {
    "seq": "DWI",
    "TR": 5000,
    "TE": 80,
    "b": 1000,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 128,
    "phase_matrix": 128,
    "slice_mm": 5,
    "NEX": 2,
    "BW": 250
  },
  "MPRAGE 3D T1": {
    "seq": "MPRAGE",
    "TR": 2300,
    "TE": 3,
    "TI": 900,
    "FA": 9,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 256,
    "phase_matrix": 256,
    "Npartitions": 176,
    "NEX": 1,
    "BW": 200
  },
  "EPI BOLD": {
    "seq": "EPI (single-shot)",
    "TR": 2000,
    "TE": 30,
    "FOV_read": 240,
    "FOV_phase": 240,
    "freq_matrix": 128,
    "phase_matrix": 128,
    "slice_mm": 4,
    "NEX": 1,
    "BW": 250,
    "n2_ghost_pct": 10,
    "pf_label": "8/8 (Full)"
  }
};

