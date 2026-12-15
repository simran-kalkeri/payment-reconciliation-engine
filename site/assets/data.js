window.RECON = {
 "board": {
  "ledger": [
   {
    "id": "L1",
    "reference": "INV3100421K7MZQ",
    "gross": 149900,
    "utr": "512345678901",
    "note": "The bank replaced the reference; the UTR still matches",
    "flags": [
     "reference_mismatch"
    ]
   },
   {
    "id": "L2",
    "reference": "ORD2025051288213",
    "gross": 24900,
    "utr": null,
    "note": "The bank added a UPI/ prefix, removed during normalization",
    "flags": [
     "reversed_payment"
    ]
   },
   {
    "id": "L3",
    "reference": "ORD2025051288214",
    "gross": 99900,
    "utr": null,
    "note": "Paid in two parts that add up to the order",
    "flags": [
     "split_settlement"
    ]
   },
   {
    "id": "L4",
    "reference": "ORD2025051288215",
    "gross": 129900,
    "utr": null,
    "note": "Same reference, but ₹5 short",
    "flags": [
     "amount_mismatch"
    ]
   },
   {
    "id": "L5",
    "reference": "INV3100422ABCDE",
    "gross": 79900,
    "utr": null,
    "note": "The bank cut the reference to 12 characters",
    "flags": [
     "reference_mismatch"
    ]
   },
   {
    "id": "L6",
    "reference": "ORD2025051288217",
    "gross": 34900,
    "utr": null,
    "note": "Two characters swapped by the bank",
    "flags": [
     "reference_mismatch"
    ]
   },
   {
    "id": "L7",
    "reference": "ORD2025051288218",
    "gross": 14900,
    "utr": null,
    "note": "Settled together with the next two in one payout",
    "flags": []
   },
   {
    "id": "L8",
    "reference": "ORD2025051288219",
    "gross": 19900,
    "utr": null,
    "note": "Part of the same payout",
    "flags": []
   },
   {
    "id": "L9",
    "reference": "ORD2025051288220",
    "gross": 29900,
    "utr": null,
    "note": "Part of the same payout",
    "flags": []
   },
   {
    "id": "L10",
    "reference": "ORD2025051288221",
    "gross": 59900,
    "utr": null,
    "note": "No money arrived",
    "flags": [
     "missing_settlement"
    ]
   },
   {
    "id": "L11",
    "reference": "AQWERTY2345ZXCVB",
    "gross": 45000,
    "utr": null,
    "note": "Two entries equally close to one credit",
    "flags": [
     "ambiguous_match"
    ]
   },
   {
    "id": "L12",
    "reference": "BQWERTY2345ZXCVB",
    "gross": 45000,
    "utr": null,
    "note": "Two entries equally close to one credit",
    "flags": [
     "ambiguous_match"
    ]
   }
  ],
  "credits": [
   {
    "id": "B1",
    "reference": "BANKREF77X2LQ9DM",
    "normalized": "BANKREF77X2LQ9DM",
    "gross": 149900,
    "fee": 275,
    "utr": "512345678901",
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B2",
    "reference": "UPI/ORD2025051288213",
    "normalized": "ORD2025051288213",
    "gross": 24900,
    "fee": 50,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B3",
    "reference": "ORD2025051288214",
    "normalized": "ORD2025051288214",
    "gross": 40000,
    "fee": 80,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B4",
    "reference": "ORD2025051288214",
    "normalized": "ORD2025051288214",
    "gross": 59900,
    "fee": 120,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B5",
    "reference": "ORD2025051288215",
    "normalized": "ORD2025051288215",
    "gross": 129400,
    "fee": 260,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B6",
    "reference": "INV3100422AB",
    "normalized": "INV3100422AB",
    "gross": 79900,
    "fee": 160,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B7",
    "reference": "ORD2025051288271",
    "normalized": "ORD2025051288271",
    "gross": 34900,
    "fee": 70,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B8",
    "reference": "PAYOUT0513M07",
    "normalized": "PAYOUT0513M07",
    "gross": 64700,
    "fee": 130,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B9",
    "reference": "CQWERTY2345ZXCVB",
    "normalized": "CQWERTY2345ZXCVB",
    "gross": 45000,
    "fee": 90,
    "utr": null,
    "entry_type": "payment",
    "flags": []
   },
   {
    "id": "B10",
    "reference": "NEFT-8842QPLM",
    "normalized": "8842QPLM",
    "gross": 50000,
    "fee": 0,
    "utr": null,
    "entry_type": "payment",
    "flags": [
     "unexpected_settlement"
    ]
   },
   {
    "id": "B11",
    "reference": "ORD2025051288213",
    "normalized": "ORD2025051288213",
    "gross": 24900,
    "fee": 0,
    "utr": null,
    "entry_type": "reversal",
    "flags": []
   }
  ],
  "steps": [
   {
    "method": "utr",
    "links": [
     {
      "ledger": "L1",
      "credits": [
       "B1"
      ],
      "probability": null
     }
    ]
   },
   {
    "method": "exact",
    "links": [
     {
      "ledger": "L2",
      "credits": [
       "B2"
      ],
      "probability": null
     }
    ]
   },
   {
    "method": "split",
    "links": [
     {
      "ledger": "L3",
      "credits": [
       "B3",
       "B4"
      ],
      "probability": null
     }
    ]
   },
   {
    "method": "diagnostic",
    "links": [
     {
      "ledger": "L4",
      "credits": [
       "B5"
      ],
      "probability": null
     }
    ]
   },
   {
    "method": "fuzzy",
    "links": [
     {
      "ledger": "L5",
      "credits": [
       "B6"
      ],
      "probability": 0.9991
     },
     {
      "ledger": "L6",
      "credits": [
       "B7"
      ],
      "probability": 0.9948
     }
    ]
   },
   {
    "method": "batch",
    "links": [
     {
      "ledger": "L7",
      "credits": [
       "B8"
      ],
      "probability": null
     },
     {
      "ledger": "L8",
      "credits": [
       "B8"
      ],
      "probability": null
     },
     {
      "ledger": "L9",
      "credits": [
       "B8"
      ],
      "probability": null
     }
    ]
   }
  ],
  "review": [
   "L11",
   "L12"
  ]
 },
 "statement": {
  "lines": [
   ":61:2505130513C149,00NTRFUPI/K7MZQ2RWX4//HDFC0000419",
   ":86:UPI CREDIT UTR 512345678901 MERCHANT-07",
   ":61:2505130513C99,00NTRFNEFT-P3XH8TBV2N//HDFC0000420",
   ":86:NEFT CR UTR:512345678902",
   ":61:2505140514D149,00NTRFK7MZQ2RWX4//HDFC0000501",
   ":86:CHARGEBACK UTR 512345678901"
  ],
  "rows": [
   {
    "reference": "UPI/K7MZQ2RWX4",
    "net": "149.00",
    "utr": "512345678901",
    "entry_type": "payment",
    "settlement_date": "2025-05-13"
   },
   {
    "reference": "NEFT-P3XH8TBV2N",
    "net": "99.00",
    "utr": "512345678902",
    "entry_type": "payment",
    "settlement_date": "2025-05-13"
   },
   {
    "reference": "K7MZQ2RWX4",
    "net": "149.00",
    "utr": "512345678901",
    "entry_type": "reversal",
    "settlement_date": "2025-05-14"
   }
  ]
 },
 "comparison": {
  "standard": {
   "model": {
    "true_links": 12260,
    "predicted_links": 12248,
    "false_links": 0,
    "missed_links": 12,
    "held_for_review": 24,
    "link_recall": 0.9990212071778141,
    "link_precision": 1.0,
    "links_by_pass": {
     "diagnostic": 153,
     "exact": 11944,
     "fuzzy": 151
    },
    "error_metrics": {
     "amount_mismatch": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 153
     },
     "duplicate_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 140
     },
     "late_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 164
     },
     "missing_settlement": {
      "fn": 12,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.9210526315789473,
      "tp": 140
     },
     "reference_mismatch": {
      "fn": 12,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.9263803680981595,
      "tp": 151
     }
    }
   },
   "rules": {
    "true_links": 12260,
    "predicted_links": 12248,
    "false_links": 0,
    "missed_links": 12,
    "held_for_review": 24,
    "link_recall": 0.9990212071778141,
    "link_precision": 1.0,
    "links_by_pass": {
     "diagnostic": 153,
     "exact": 11944,
     "fuzzy": 151
    },
    "error_metrics": {
     "amount_mismatch": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 153
     },
     "duplicate_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 140
     },
     "late_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 164
     },
     "missing_settlement": {
      "fn": 12,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.9210526315789473,
      "tp": 140
     },
     "reference_mismatch": {
      "fn": 12,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.9263803680981595,
      "tp": 151
     }
    }
   }
  },
  "stress": {
   "model": {
    "true_links": 9062,
    "predicted_links": 9019,
    "false_links": 0,
    "missed_links": 43,
    "held_for_review": 62,
    "link_recall": 0.9952549106157581,
    "link_precision": 1.0,
    "links_by_pass": {
     "batch": 151,
     "diagnostic": 141,
     "exact": 4177,
     "fuzzy": 282,
     "split": 100,
     "utr": 4168
    },
    "error_metrics": {
     "amount_mismatch": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 240
     },
     "duplicate_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 160
     },
     "late_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 209
     },
     "missing_settlement": {
      "fn": 19,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.8827160493827161,
      "tp": 143
     },
     "reference_mismatch": {
      "fn": 12,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.972972972972973,
      "tp": 432
     },
     "reversed_payment": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 60
     },
     "split_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 100
     }
    }
   },
   "rules": {
    "true_links": 9062,
    "predicted_links": 8859,
    "false_links": 0,
    "missed_links": 203,
    "held_for_review": 162,
    "link_recall": 0.9775987640697418,
    "link_precision": 1.0,
    "links_by_pass": {
     "batch": 151,
     "diagnostic": 141,
     "exact": 4177,
     "fuzzy": 122,
     "split": 100,
     "utr": 4168
    },
    "error_metrics": {
     "amount_mismatch": {
      "fn": 60,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.75,
      "tp": 180
     },
     "duplicate_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 160
     },
     "late_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 209
     },
     "missing_settlement": {
      "fn": 19,
      "fp": 60,
      "precision": 0.7044334975369458,
      "recall": 0.8827160493827161,
      "tp": 143
     },
     "reference_mismatch": {
      "fn": 172,
      "fp": 0,
      "precision": 1.0,
      "recall": 0.6126126126126126,
      "tp": 272
     },
     "reversed_payment": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 60
     },
     "split_settlement": {
      "fn": 0,
      "fp": 0,
      "precision": 1.0,
      "recall": 1.0,
      "tp": 100
     }
    }
   }
  }
 },
 "curve": [
  {
   "threshold": 0.5,
   "model_links": 428,
   "precision": 1.0,
   "review_queue": 93
  },
  {
   "threshold": 0.6,
   "model_links": 428,
   "precision": 1.0,
   "review_queue": 93
  },
  {
   "threshold": 0.7,
   "model_links": 428,
   "precision": 1.0,
   "review_queue": 93
  },
  {
   "threshold": 0.8,
   "model_links": 427,
   "precision": 1.0,
   "review_queue": 94
  },
  {
   "threshold": 0.85,
   "model_links": 424,
   "precision": 1.0,
   "review_queue": 99
  },
  {
   "threshold": 0.9,
   "model_links": 416,
   "precision": 1.0,
   "review_queue": 108
  },
  {
   "threshold": 0.95,
   "model_links": 410,
   "precision": 1.0,
   "review_queue": 116
  },
  {
   "threshold": 0.97,
   "model_links": 410,
   "precision": 1.0,
   "review_queue": 116
  },
  {
   "threshold": 0.98,
   "model_links": 410,
   "precision": 1.0,
   "review_queue": 116
  },
  {
   "threshold": 0.99,
   "model_links": 410,
   "precision": 1.0,
   "review_queue": 116
  },
  {
   "threshold": 0.995,
   "model_links": 207,
   "precision": 1.0,
   "review_queue": 319
  }
 ],
 "threshold": 0.5,
 "pairs": 497,
 "scale": {
  "ledger_rows": 1000000,
  "settlement_rows": 983054,
  "match_seconds": 17.45,
  "rows_per_second": 113610,
  "match_peak_mib": 2158.8,
  "links": 981155,
  "held_for_review": 4921,
  "run": "https://github.com/simran-kalkeri/payment-reconciliation-engine/actions/runs/49361366418"
 }
};
