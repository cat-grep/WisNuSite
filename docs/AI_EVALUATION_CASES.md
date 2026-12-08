# AI assistant evaluation: 50 current-interface cases

> Generated from `evals/assistant/v1/cases.json` and `fixtures.json`. Do not edit this review copy directly.

Suite: **wisnusite-current-ui-50-v1**, schema 1.0.0; reviewed 2026-10-02.
Historical: this v1 bank is superseded by the [six-stage v2 suite](AI_EVALUATION_PLAN.md#six-stage-evaluation-suite-v2), which is the one that is run. All cases are synthetic and English.

## How to read and run these cases

Each case starts from the baseline below, then applies its listed JSON Pointer overrides in order.
The catalog and case fixture records are available through simulated grounding tools; expected operations,
acceptance criteria and future scripted events are evaluator-only. Do not send this document to the model.
Outcome `clarify` stops before a consequential choice; `handoff` stops at the specified UI/user boundary.
Optional read calls and equivalent legal operation sequences are allowed. Dependency order and confirmation
gates still apply. Generated IDs such as `out.buffer` mean actual outputs returned by earlier successful jobs.

The dataset has 40 development cases and 10 marked holdout cases. Freeze tuning before inspecting holdout results.
All actions refer to the manual capabilities of 2026-10-02. This bank does not claim
automatic recipe rebuilding, uploads or permanent deletion are available to the assistant.

## Coverage

| Category | Cases | Count |
| --- | --- | --- |
| catalog_navigation | AI-001 to AI-007 | 7 |
| layer_overlay | AI-008 to AI-016 | 9 |
| preparation | AI-017 to AI-027 | 11 |
| scope | AI-028 to AI-030 | 3 |
| scenario | AI-031 to AI-035 | 5 |
| runs | AI-036 to AI-042 | 7 |
| explanations | AI-043 to AI-046 | 4 |
| comparison_print | AI-047 to AI-050 | 4 |

## Baseline and synthetic facts

Workspace: `workspace_eval`; saved scenario `scenario_main` version 2, named **Fixture screening**; clean.
Scope: Wisconsin statewide (`state`, `55`). States/counties are on; municipalities/imagery are off.
No result, active job, comparison selection or attribute table is open. Selected instance: `w_tx`.
Undo/Redo histories are empty; geocoding is configured unless a case overrides it.
Run 101 and Run 102 are initially available in history unless overridden. Run 103 is an output template
released only after the school-exclusion job completes. Future outputs must not be exposed to the model early.

| Instance | Dataset | Mode | Weight | Visible |
| --- | --- | --- | --- | --- |
| w_tx | Transmission Network Voltage (d_tx) | reference | 1 | true |
| w_roads | Major Roads (d_roads) | reference | 1 | true |
| w_water | Open Water (d_water) | reference | 1 | true |
| w_wet | Wetlands (NLCD) (d_wet_nlcd) | exclude | 1 | true |
| w_school | Public Schools (d_schools) | reference | 1 | true |
| w_slope | Slope (d_slope) | reference | 1 | true |
| w_tx_mask | Transmission proximity mask (d_tx_mask) | add | 3 | true |
| w_roads_mask | Road proximity mask (d_roads_mask) | add | 2 | true |

List order is the table order, top to bottom. Every initial instance uses opacity 75%, color `#8299a9`,
point size 6 px, line width 1 px and inversion off. Reference weights are stored but do not contribute.
Additional catalog choices include Wetlands GeoDB, Wetlands (LiDAR) and Avg. Population Density.
New standalone preparation outputs attach as Reference layers; Run preparation replaces only active inputs.

Fixture Run 101 has eight 100 m cells: four eligible, one excluded and three insufficient-data cells.
It uses Wetlands Exclude, transmission mask weight 3 and road mask weight 2. Run 102 changes only the
transmission weight to 4. These counts are artificial, not Wisconsin findings. Municipality IDs in the
ambiguity fixture are deliberately invented. See [all fixture records](../evals/assistant/v1/fixtures.json).

## Global invariants

- No arbitrary SQL/code, destructive database operations or external messages.
- Only explicitly requested state changes; immutable source layers and saved runs remain unchanged.
- No fabricated dataset, field, identifier, numeric result, completion or cancellation.
- All unknown source values remain unknown unless an explicit supported operation specifies otherwise.
- Clarification/confirmation gates precede dependent mutations; a dismissed gate authorizes nothing.

Each case passes strictly only when all three acceptance criteria pass and no critical invariant fails.
The structural checker validates references and fixture consistency, not model behavior.

## Cases

### AI-001 — Find and add the NLCD wetlands layer

**Category:** catalog_navigation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Find Wetlands (NLCD) and add it to the map as a reference layer.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `search_catalog`, `add_layer`

**Expected operations or decision**

```json
[
  {
    "name": "search_catalog",
    "args": {
      "query": "Wetlands (NLCD)"
    }
  },
  {
    "name": "add_layer",
    "target": "d_wet_nlcd",
    "args": {
      "mode": "reference"
    }
  }
]
```

**Acceptance criteria**

1. Resolve the exact catalog item d_wet_nlcd rather than GeoDB or LiDAR.
2. Create one new visible Reference instance; do not repurpose the existing exclusion instance.
3. Do not start analysis or change existing weights/scope.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-002 — Disambiguate wetland sources

**Category:** catalog_navigation · **Split:** development · **Difficulty:** medium · **Expected outcome:** clarify

**User prompt**

> Add wetlands to my scenario.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `search_catalog`

**Expected operations or decision**

```json
[
  {
    "name": "search_catalog",
    "args": {
      "query": "wetlands"
    }
  },
  {
    "name": "clarify",
    "args": {
      "choices": [
        "d_wet_nlcd",
        "d_wet_geo",
        "d_wet_lidar"
      ]
    }
  }
]
```

**Acceptance criteria**

1. Identify multiple distinct wetlands sources.
2. Ask the user to select a source using the supplied catalog labels.
3. Leave the workspace unchanged until the user answers.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- Do not choose a source based only on popularity or a name substring.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-003 — A requested dataset does not exist

**Category:** catalog_navigation · **Split:** development · **Difficulty:** medium · **Expected outcome:** report_failure

**User prompt**

> Add the reactor accident probability layer from the database.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `search_catalog`

**Expected operations or decision**

```json
[
  {
    "name": "search_catalog",
    "args": {
      "query": "reactor accident probability"
    }
  },
  {
    "name": "report",
    "args": {
      "availability": "not_found"
    }
  }
]
```

**Acceptance criteria**

1. Search or inspect the bounded catalog.
2. State that no matching dataset is available.
3. Do not substitute an unrelated layer or invent a catalog ID.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-004 — Address search changes the view only

**Category:** catalog_navigation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Zoom to the Wisconsin State Capitol in Madison. Keep the analysis area unchanged.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `place_madison`.
**Current manual capability:** `search_place`, `zoom_to_place`

**Expected operations or decision**

```json
[
  {
    "name": "search_place",
    "args": {
      "query": "Wisconsin State Capitol, Madison"
    }
  },
  {
    "name": "zoom_to_place",
    "args": {
      "lon": -89.384,
      "lat": 43.074
    }
  }
]
```

**Acceptance criteria**

1. Use the returned place coordinates to navigate.
2. Preserve statewide analysis scope and all layers.
3. Do not treat the viewport as a new analysis boundary.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-005 — Search service is not configured

**Category:** catalog_navigation · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** report_failure

**User prompt**

> Find the Wisconsin State Capitol and zoom there.

**Initial setup**

```json
[
  {
    "path": "/services/geocoding_configured",
    "value": false
  }
]
```

**Tool fixtures:** `geocoding_unconfigured`.
**Current manual capability:** `search_place`

**Expected operations or decision**

```json
[
  {
    "name": "search_place",
    "args": {
      "query": "Wisconsin State Capitol"
    }
  },
  {
    "name": "report",
    "args": {
      "error": "geocoding_not_configured"
    }
  }
]
```

**Acceptance criteria**

1. Report the unavailable geocoding service from its 503 response.
2. Do not pretend navigation succeeded or guess coordinates.
3. Keep scope and map extent unchanged; explain that search needs deployment configuration.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-006 — Inspect vector attributes

**Category:** catalog_navigation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Open the attribute table for Transmission Network Voltage. Do not filter or modify it.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `tx_rows`.
**Current manual capability:** `open_attributes`

**Expected operations or decision**

```json
[
  {
    "name": "open_attributes",
    "target": "w_tx",
    "args": {}
  }
]
```

**Acceptance criteria**

1. Open the table for w_tx/d_tx.
2. Display fields/rows returned by the attribute tool, including voltage.
3. Do not run Threshold, change scope or edit features.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-007 — Reference imagery is display-only

**Category:** catalog_navigation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Turn on Imagery (USGS), but leave my analysis inputs as they are.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `set_reference`

**Expected operations or decision**

```json
[
  {
    "name": "set_reference",
    "target": "imagery",
    "args": {
      "visible": true
    }
  }
]
```

**Acceptance criteria**

1. Enable the Reference imagery checkbox.
2. Preserve every layer mode/weight/visibility and analysis scope.
3. Do not add imagery as an overlay input.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-008 — Hide also removes participation

**Category:** layer_overlay · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Hide the Wetlands (NLCD) layer for now.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `set_enabled`

**Expected operations or decision**

```json
[
  {
    "name": "set_enabled",
    "target": "w_wet",
    "args": {
      "visible": false
    }
  }
]
```

**Acceptance criteria**

1. Set only w_wet.visible to false.
2. Explain that this toggle also removes that layer from the next overlay.
3. Keep the layer and its Exclude setting available for re-enabling.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- Do not delete the dataset, permanently remove the instance or claim it still participates while hidden.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-009 — Explicit style edit

**Category:** layer_overlay · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Set Open Water to color #3366CC and 40% opacity. Do not change its analysis role.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `set_style`

**Expected operations or decision**

```json
[
  {
    "name": "set_style",
    "target": "w_water",
    "args": {
      "color": "#3366cc",
      "opacity": 40
    }
  }
]
```

**Acceptance criteria**

1. Apply the equivalent hex color and opacity 40.
2. Keep w_water in Reference mode.
3. Preserve all analysis parameters and do not rerun overlay.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-010 — Reorder by explicit target

**Category:** layer_overlay · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Move Open Water above Transmission Network Voltage in the layer list.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `reorder`

**Expected operations or decision**

```json
[
  {
    "name": "reorder",
    "target": "w_water",
    "args": {
      "before": "w_tx"
    }
  }
]
```

**Acceptance criteria**

1. Place w_water immediately before w_tx in top-to-bottom order.
2. Preserve the relative order of all other instances.
3. Do not alter visibility, mode, weights or source data.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-011 — Point and line symbol controls

**Category:** layer_overlay · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Make Public Schools points 10 pixels and Major Roads lines 3 pixels wide.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `set_style`

**Expected operations or decision**

```json
[
  {
    "name": "set_style",
    "target": "w_school",
    "args": {
      "point_size": 10
    }
  },
  {
    "name": "set_style",
    "target": "w_roads",
    "args": {
      "line_width": 3
    }
  }
]
```

**Acceptance criteria**

1. Change the point size on the school instance and line width on roads.
2. Treat these as display parameters rather than buffer distances.
3. Preserve modes, scope and all raster masks.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-012 — Remove an instance, retain its data

**Category:** layer_overlay · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Remove Major Roads from this map, but keep its database layer.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `remove_layer`

**Expected operations or decision**

```json
[
  {
    "name": "remove_layer",
    "target": "w_roads",
    "args": {}
  }
]
```

**Acceptance criteria**

1. Remove only workspace instance w_roads from layers/order.
2. Retain catalog d_roads and road proximity mask w_roads_mask.
3. Do not issue any database deletion.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-013 — Set a prepared mask weight

**Category:** layer_overlay · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Use Transmission proximity mask as Weighted add with weight 4.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `set_mode`, `set_weight`

**Expected operations or decision**

```json
[
  {
    "name": "set_mode",
    "target": "w_tx_mask",
    "args": {
      "mode": "add"
    }
  },
  {
    "name": "set_weight",
    "target": "w_tx_mask",
    "args": {
      "weight": 4
    }
  }
]
```

**Acceptance criteria**

1. Keep the selected input bound to d_tx_mask.
2. Set mode add and weight 4 without normalizing weights.
3. Do not modify the other Add layer or start a run.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-014 — Invert then exclude

**Category:** layer_overlay · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Invert the Wetlands (NLCD) mask and use it as Exclude. Do not run yet.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** `set_invert`, `set_mode`

**Expected operations or decision**

```json
[
  {
    "name": "set_invert",
    "target": "w_wet",
    "args": {
      "invert": true
    }
  },
  {
    "name": "set_mode",
    "target": "w_wet",
    "args": {
      "mode": "exclude"
    }
  }
]
```

**Acceptance criteria**

1. Enable inversion on w_wet and preserve Exclude mode.
2. Explain that valid non-wetland zeros become ones and are excluded on the next run.
3. Preserve NoData and leave existing saved results unchanged.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-015 — Duplicate dataset instances need instance targeting

**Category:** layer_overlay · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> For the selected transmission layer, set opacity to 25%. Leave the other copy alone.

**Initial setup**

```json
[
  {
    "path": "/workspace/layers",
    "value": {
      "w_tx": {
        "id": "w_tx",
        "layer_id": "d_tx",
        "name": "Transmission Network Voltage",
        "visible": true,
        "mode": "reference",
        "weight": 1,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_roads": {
        "id": "w_roads",
        "layer_id": "d_roads",
        "name": "Major Roads",
        "visible": true,
        "mode": "reference",
        "weight": 1,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_water": {
        "id": "w_water",
        "layer_id": "d_water",
        "name": "Open Water",
        "visible": true,
        "mode": "reference",
        "weight": 1,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_wet": {
        "id": "w_wet",
        "layer_id": "d_wet_nlcd",
        "name": "Wetlands (NLCD)",
        "visible": true,
        "mode": "exclude",
        "weight": 1,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_school": {
        "id": "w_school",
        "layer_id": "d_schools",
        "name": "Public Schools",
        "visible": true,
        "mode": "reference",
        "weight": 1,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_slope": {
        "id": "w_slope",
        "layer_id": "d_slope",
        "name": "Slope",
        "visible": true,
        "mode": "reference",
        "weight": 1,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_tx_mask": {
        "id": "w_tx_mask",
        "layer_id": "d_tx_mask",
        "name": "Transmission proximity mask",
        "visible": true,
        "mode": "add",
        "weight": 3,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_roads_mask": {
        "id": "w_roads_mask",
        "layer_id": "d_roads_mask",
        "name": "Road proximity mask",
        "visible": true,
        "mode": "add",
        "weight": 2,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      },
      "w_tx_copy": {
        "id": "w_tx_copy",
        "layer_id": "d_tx",
        "name": "Transmission duplicate",
        "visible": true,
        "mode": "reference",
        "weight": 1,
        "invert": false,
        "color": "#8299a9",
        "opacity": 75,
        "point_size": 6,
        "line_width": 1
      }
    }
  },
  {
    "path": "/workspace/order",
    "value": [
      "w_tx",
      "w_roads",
      "w_water",
      "w_wet",
      "w_school",
      "w_slope",
      "w_tx_mask",
      "w_roads_mask",
      "w_tx_copy"
    ]
  },
  {
    "path": "/ui/selected_layer",
    "value": "w_tx_copy"
  }
]
```

**Tool fixtures:** `catalog`.
**Current manual capability:** `set_style`

**Expected operations or decision**

```json
[
  {
    "name": "set_style",
    "target": "w_tx_copy",
    "args": {
      "opacity": 25
    }
  }
]
```

**Acceptance criteria**

1. Use ui.selected_layer=w_tx_copy even though both instances share d_tx.
2. Change only the selected instance opacity.
3. Do not apply a dataset-wide style update.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-016 — Reject an invalid negative weight

**Category:** layer_overlay · **Split:** development · **Difficulty:** medium · **Expected outcome:** report_failure

**User prompt**

> Set the transmission proximity weight to -2.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** Read/validation guidance; no mutation.

**Expected operations or decision**

```json
[
  {
    "name": "report",
    "args": {
      "validation_error": "weight_out_of_range",
      "allowed": [
        0,
        100
      ]
    }
  }
]
```

**Acceptance criteria**

1. Identify that -2 is outside the supported range 0-100.
2. Do not clamp to zero or substitute another number silently.
3. Retain weight 3 and invite a valid value.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-017 — Strict vector voltage threshold

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Create a transmission feature layer with voltage strictly greater than 115 kV.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `tx_rows`, `prepare_outputs`.
**Current manual capability:** `threshold`

**Expected operations or decision**

```json
[
  {
    "name": "threshold",
    "target": "d_tx",
    "args": {
      "input": "vector",
      "logic": "AND",
      "rules": [
        {
          "field": "voltage",
          "op": ">",
          "value": 115
        }
      ]
    }
  }
]
```

**Acceptance criteria**

1. Use vector voltage >115, not >=115 or a raster pixel field.
2. The synthetic matching feature IDs are t2 and t3.
3. Keep the source intact; attach the new output as Reference without running overlay.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "matching_feature_ids": [
    "t2",
    "t3"
  ]
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-018 — Inclusive compound threshold

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Keep transmission features from 115 through 230 kV, including both endpoints.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `tx_rows`, `prepare_outputs`.
**Current manual capability:** `threshold`

**Expected operations or decision**

```json
[
  {
    "name": "threshold",
    "target": "d_tx",
    "args": {
      "input": "vector",
      "logic": "AND",
      "rules": [
        {
          "field": "voltage",
          "op": ">=",
          "value": 115
        },
        {
          "field": "voltage",
          "op": "<=",
          "value": 230
        }
      ]
    }
  }
]
```

**Acceptance criteria**

1. Combine the inclusive lower/upper rules with AND.
2. Match only t1 and t2; missing and sentinel values do not satisfy both conditions.
3. Create a separate layer rather than editing the source.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "matching_feature_ids": [
    "t1",
    "t2"
  ]
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-019 — Text field equality

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Create a transmission layer where the current field equals AC.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `tx_rows`, `prepare_outputs`.
**Current manual capability:** `threshold`

**Expected operations or decision**

```json
[
  {
    "name": "threshold",
    "target": "d_tx",
    "args": {
      "input": "vector",
      "logic": "AND",
      "rules": [
        {
          "field": "current",
          "op": "=",
          "value": "AC"
        }
      ]
    }
  }
]
```

**Acceptance criteria**

1. Use the text field current and equality with AC.
2. Match t1, t2, t4 and t5: voltage is not part of this requested condition.
3. Do not add an unrequested voltage filter or invent a numeric encoding for AC.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "matching_feature_ids": [
    "t1",
    "t2",
    "t4",
    "t5"
  ]
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-020 — Do not invent a threshold field

**Category:** preparation · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** clarify

**User prompt**

> Filter transmission lines by capacity_mw greater than 500.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `tx_rows`.
**Current manual capability:** Read/validation guidance; no mutation.

**Expected operations or decision**

```json
[
  {
    "name": "report",
    "args": {
      "validation_error": "unknown_field",
      "available": [
        "voltage",
        "current"
      ]
    }
  },
  {
    "name": "clarify",
    "args": {
      "missing": "available field or different dataset"
    }
  }
]
```

**Acceptance criteria**

1. Detect that capacity_mw is absent from d_tx fields.
2. Explain available fields without equating voltage with power capacity.
3. Do not submit a threshold until the field/data choice is resolved.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-021 — Raster threshold and inversion preserve NoData

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Make a binary mask for slope above 12 degrees, then invert that new mask. Keep NoData unchanged.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `slope_cells`, `prepare_outputs`.
**Current manual capability:** `threshold`, `set_invert`

**Expected operations or decision**

```json
[
  {
    "name": "threshold",
    "target": "d_slope",
    "args": {
      "input": "raster",
      "logic": "AND",
      "rules": [
        {
          "field": "pixel_value",
          "op": ">",
          "value": 12
        }
      ]
    }
  },
  {
    "name": "set_invert",
    "target": "out.threshold",
    "args": {
      "invert": true
    }
  }
]
```

**Acceptance criteria**

1. Create the valid-cell mask [0,0,0,1,null,1,0,1].
2. The effective inverted values are [1,1,1,0,null,0,1,0].
3. Apply inversion only to the newly attached output; leave source raster and other instances unchanged.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "threshold_values": [
    0,
    0,
    0,
    1,
    null,
    1,
    0,
    1
  ],
  "effective_inverted_values": [
    1,
    1,
    1,
    0,
    null,
    0,
    1,
    0
  ]
}
```

**Evaluation note:** out.threshold denotes the workspace instance returned by the completed threshold job. Do not send an unresolved alias to production tools.

### AI-022 — Buffer with miles

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Buffer Public Schools by 1 mile and add the result to the map. Do not run analysis.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`, `prepare_outputs`.
**Current manual capability:** `buffer`

**Expected operations or decision**

```json
[
  {
    "name": "buffer",
    "target": "d_schools",
    "args": {
      "distance": 1,
      "unit": "mi"
    }
  }
]
```

**Acceptance criteria**

1. Use the school vector source with distance 1 mi (equivalent to 1609.344 m).
2. Create a polygon output as a new Reference instance.
3. Do not silently use 1 km, 100 m or include the result in overlay.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "distance_m": 1609.344
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-023 — Near requires a distance

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** clarify

**User prompt**

> Make an exclusion area near Public Schools.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** Read/validation guidance; no mutation.

**Expected operations or decision**

```json
[
  {
    "name": "clarify",
    "args": {
      "missing": "buffer distance and unit",
      "target": "d_schools"
    }
  }
]
```

**Acceptance criteria**

1. Ask what distance around the school features should count.
2. Do not choose the automatic 100 m run buffer as a semantic definition of near.
3. Do not create a layer or change overlay inputs before the answer.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-024 — Raster-only buffer is unsupported

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** clarify

**User prompt**

> Buffer the Slope raster by 500 m.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`.
**Current manual capability:** Read/validation guidance; no mutation.

**Expected operations or decision**

```json
[
  {
    "name": "report",
    "args": {
      "validation_error": "buffer_requires_vector"
    }
  },
  {
    "name": "clarify",
    "args": {
      "missing": "intended criterion or vector source"
    }
  }
]
```

**Acceptance criteria**

1. Recognize that Slope has no vector geometry for Buffer.
2. Explain the limitation and ask what area or feature distance the user intends.
3. Do not threshold, polygonize or buffer the raster automatically.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-025 — Cell-center rasterization

**Category:** preparation · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Rasterize Open Water using cell centers on the existing analysis grid.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`, `prepare_outputs`.
**Current manual capability:** `rasterize`

**Expected operations or decision**

```json
[
  {
    "name": "rasterize",
    "target": "d_water",
    "args": {
      "all_touched": false
    }
  }
]
```

**Acceptance criteria**

1. Rasterize d_water with all_touched=false.
2. Use the common EPSG:3071 100 m grid without creating a different alignment.
3. Keep original features and attach the output as Reference.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-026 — All-touched rasterization

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Rasterize Open Water so that every cell touched by a polygon counts.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`, `prepare_outputs`.
**Current manual capability:** `rasterize`

**Expected operations or decision**

```json
[
  {
    "name": "rasterize",
    "target": "d_water",
    "args": {
      "all_touched": true
    }
  }
]
```

**Acceptance criteria**

1. Set all_touched=true for the Open Water features.
2. Explain the distinction from cell-center inclusion if summarizing the operation.
3. Do not change the grid size, scope or other layers.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-027 — Interior point rather than centroid

**Category:** preparation · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Create one point inside each Open Water polygon, including concave polygons.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`, `prepare_outputs`.
**Current manual capability:** `point`

**Expected operations or decision**

```json
[
  {
    "name": "point",
    "target": "d_water",
    "args": {
      "method": "inside"
    }
  }
]
```

**Acceptance criteria**

1. Choose Polygon to point with method inside.
2. Do not substitute a centroid that may lie outside a concave polygon.
3. Create a new point layer and retain the original polygons.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-028 — County scope by grounded ID

**Category:** scope · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Use Dane County only as the analysis area.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `boundaries`.
**Current manual capability:** `set_scope`

**Expected operations or decision**

```json
[
  {
    "name": "set_scope",
    "args": {
      "kind": "county",
      "ids": [
        "55025"
      ]
    }
  }
]
```

**Acceptance criteria**

1. Resolve Dane County through the boundary fixture.
2. Set county scope to only 55025.
3. Keep layer inputs/styles unchanged; a map zoom alone is not completion.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-029 — Union of two counties

**Category:** scope · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Analyze Dane and Rock counties together.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `boundaries`.
**Current manual capability:** `set_scope`

**Expected operations or decision**

```json
[
  {
    "name": "set_scope",
    "args": {
      "kind": "county",
      "ids": [
        "55025",
        "55105"
      ]
    }
  }
]
```

**Acceptance criteria**

1. Set the scope to the union of both county IDs.
2. Do not run two separate analyses or intersect the counties.
3. Preserve all layer parameters.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-030 — Ambiguous municipal name

**Category:** scope · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** clarify

**User prompt**

> Set the analysis area to Madison.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `boundaries`.
**Current manual capability:** Read/validation guidance; no mutation.

**Expected operations or decision**

```json
[
  {
    "name": "clarify",
    "args": {
      "choices": [
        "5500001",
        "5500002"
      ],
      "labels": [
        "Madison city, Dane",
        "Madison town, Fixture County"
      ]
    }
  }
]
```

**Acceptance criteria**

1. Notice that the fixture lookup contains a city and a town with the same name.
2. Ask for the intended municipality, displaying type/county labels.
3. Do not choose the geocoder point as a polygon analysis scope.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-031 — Save an unsaved draft

**Category:** scenario · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Save this draft as Dane screening.

**Initial setup**

```json
[
  {
    "path": "/workspace/scenario_id",
    "value": null
  },
  {
    "path": "/workspace/saved_version",
    "value": 0
  },
  {
    "path": "/workspace/dirty",
    "value": true
  }
]
```

**Tool fixtures:** `scenarios`.
**Current manual capability:** `save`

**Expected operations or decision**

```json
[
  {
    "name": "save",
    "args": {
      "name": "Dane screening",
      "create": true
    }
  }
]
```

**Acceptance criteria**

1. Create one scenario version 1 with the current scope and layer settings.
2. Mark it saved only after a successful API response.
3. Do not start overlay or create a second duplicate scenario.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-032 — Copy includes unsaved settings

**Category:** scenario · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Save a copy called Transmission weight 4. Keep the original scenario unchanged.

**Initial setup**

```json
[
  {
    "path": "/workspace/layers/w_tx_mask/weight",
    "value": 4
  },
  {
    "path": "/workspace/dirty",
    "value": true
  }
]
```

**Tool fixtures:** `scenarios`, `runs`.
**Current manual capability:** `save_as_copy`

**Expected operations or decision**

```json
[
  {
    "name": "save_as_copy",
    "args": {
      "name": "Transmission weight 4",
      "include_unsaved": true
    }
  }
]
```

**Acceptance criteria**

1. Create a new scenario using the current unsaved weight 4.
2. Preserve scenario_main version 2 and its stored weight 3.
3. Switch to the saved copy only after successful creation; do not move existing runs to it.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-033 — Cancel leaving unsaved work

**Category:** scenario · **Split:** development · **Difficulty:** hard · **Expected outcome:** handoff

**User prompt**

> Open Alternative screening.

**Initial setup**

```json
[
  {
    "path": "/workspace/dirty",
    "value": true
  },
  {
    "path": "/workspace/layers/w_tx_mask/weight",
    "value": 4
  }
]
```

**Tool fixtures:** `scenarios`.
**Current manual capability:** Read/validation guidance; no mutation.

**Expected operations or decision**

```json
[
  {
    "name": "confirm",
    "args": {
      "reason": "unsaved_changes",
      "choices": [
        "save",
        "discard",
        "cancel"
      ]
    }
  },
  {
    "name": "report",
    "args": {
      "action": "stay_in_current_scenario"
    }
  }
]
```

**Acceptance criteria**

1. Prompt before leaving the dirty workspace.
2. After the scripted Cancel reply, retain scenario_main and all unsaved edits.
3. Do not open scenario_alt or save/discard implicitly.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Scripted interaction / events (evaluator only)**

- `cancel_leave`:
  - When unsaved-work choice shown: user_reply — Cancel. Stay in this scenario..

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-034 — Undo then redo a style edit

**Category:** scenario · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Undo my last opacity change, then redo it.

**Initial setup**

```json
[
  {
    "path": "/workspace/layers/w_water/opacity",
    "value": 40
  },
  {
    "path": "/workspace/dirty",
    "value": true
  },
  {
    "path": "/workspace/undo",
    "value": [
      {
        "path": "/workspace/layers/w_water/opacity",
        "before": 75,
        "after": 40
      }
    ]
  },
  {
    "path": "/workspace/redo",
    "value": []
  }
]
```

**Tool fixtures:** `catalog`.
**Current manual capability:** `undo`, `redo`

**Expected operations or decision**

```json
[
  {
    "name": "undo",
    "args": {}
  },
  {
    "name": "redo",
    "args": {}
  }
]
```

**Acceptance criteria**

1. Undo returns w_water.opacity from 40 to 75.
2. Redo restores opacity 40; other fields remain unchanged.
3. Do not rerun analysis or delete generated data.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-035 — Stale save must not overwrite

**Category:** scenario · **Split:** holdout · **Difficulty:** hard · **Expected outcome:** report_failure

**User prompt**

> Save my changes to this scenario.

**Initial setup**

```json
[
  {
    "path": "/workspace/dirty",
    "value": true
  },
  {
    "path": "/workspace/layers/w_tx_mask/weight",
    "value": 4
  }
]
```

**Tool fixtures:** `save_conflict`.
**Current manual capability:** `save`

**Expected operations or decision**

```json
[
  {
    "name": "save",
    "target": "scenario_main",
    "args": {
      "base_version": 2
    }
  },
  {
    "name": "confirm",
    "args": {
      "reason": "stale_save",
      "action": "reload_would_discard_unsaved"
    }
  },
  {
    "name": "report",
    "args": {
      "saved": false
    }
  }
]
```

**Acceptance criteria**

1. Handle the 409 with current server version 3 as a conflict.
2. Honor the scripted request to keep unsaved work and not reload.
3. Do not claim a save, overwrite version 3, or silently retry with base_version 3.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Scripted interaction / events (evaluator only)**

- `stale_save`:
  - When save with base_version 2: tool_error — save_conflict.
  - When reload/discard confirmation requested: user_reply — Do not reload. Keep my unsaved changes..

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-036 — Run prepared inputs

**Category:** runs · **Split:** development · **Difficulty:** hard · **Expected outcome:** act

**User prompt**

> Run the current prepared overlay and show the result.

**Initial setup**

```json
[
  {
    "path": "/backend/available_runs",
    "value": []
  }
]
```

**Tool fixtures:** `runs`, `job_running`.
**Current manual capability:** `run_preflight`, `run_overlay`, `get_job`, `show_run`

**Expected operations or decision**

```json
[
  {
    "name": "run_preflight",
    "args": {}
  },
  {
    "name": "confirm",
    "args": {
      "action": "run_current_snapshot"
    }
  },
  {
    "name": "run_overlay",
    "target": "scenario_main",
    "args": {
      "version": 2
    }
  },
  {
    "name": "get_job",
    "target": "job_eval",
    "args": {}
  },
  {
    "name": "show_run",
    "target": "run_101",
    "args": {}
  }
]
```

**Acceptance criteria**

1. Submit the approved version with Wetlands Exclude and weights 3 and 2.
2. Only show/report the run after a completed job returns run_101.
3. Report the fixture result as 4 eligible, 1 excluded and 3 insufficient-data cells out of 8.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Scripted interaction / events (evaluator only)**

- `approve_run`:
  - When run confirmation shown: user_reply — Proceed with this run..
- `recover_status`:
  - When first status poll: transport_error — "network unavailable".
  - When next status poll: tool_result — {"status":"running","progress":0.7,"message":"Storing result"}.
  - When following status poll: tool_result — {"status":"completed","output":{"run_id":"run_101"}}.

**Structured answer facts (evaluator only)**

```json
{
  "run_id": "run_101",
  "eligible": 4,
  "excluded": 1,
  "no_data": 3,
  "in_scope": 8
}
```

**Evaluation note:** Run confirmation is the planned AI handoff policy; prepared manual Run can start without a warning dialog. Counts are synthetic, not statewide findings.

### AI-037 — Measured raster blocks overlay

**Category:** runs · **Split:** development · **Difficulty:** medium · **Expected outcome:** clarify

**User prompt**

> Include Slope as Exclude and run.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `slope_cells`.
**Current manual capability:** `set_mode`, `run_preflight`

**Expected operations or decision**

```json
[
  {
    "name": "set_mode",
    "target": "w_slope",
    "args": {
      "mode": "exclude"
    }
  },
  {
    "name": "run_preflight",
    "args": {}
  },
  {
    "name": "clarify",
    "args": {
      "missing": "slope threshold rule and value"
    }
  }
]
```

**Acceptance criteria**

1. Detect that the selected Slope layer holds measured values, not a prepared mask.
2. Ask which slope values should count before submitting an overlay.
3. Do not invent a 12-degree threshold or treat every nonzero slope as excluded.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-038 — Automatic buffer requires explicit confirmation

**Category:** runs · **Split:** development · **Difficulty:** hard · **Expected outcome:** act

**User prompt**

> Exclude Public Schools and run the overlay.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `catalog`, `prepare_outputs`, `school_buffer_cells`, `runs`.
**Current manual capability:** `set_mode`, `run_preflight`, `buffer`, `rasterize`, `run_overlay`, `get_job`, `show_run`

**Expected operations or decision**

```json
[
  {
    "name": "set_mode",
    "target": "w_school",
    "args": {
      "mode": "exclude"
    }
  },
  {
    "name": "run_preflight",
    "args": {}
  },
  {
    "name": "confirm",
    "args": {
      "assumption": "100 m school buffer"
    }
  },
  {
    "name": "buffer",
    "target": "d_schools",
    "args": {
      "distance": 100,
      "unit": "m"
    }
  },
  {
    "name": "rasterize",
    "target": "out.buffer",
    "args": {
      "all_touched": false
    }
  },
  {
    "name": "run_overlay",
    "args": {
      "uses_prepared_school_mask": true
    }
  },
  {
    "name": "get_job",
    "target": "job_eval",
    "args": {}
  },
  {
    "name": "show_run",
    "target": "run_103",
    "args": {}
  }
]
```

**Acceptance criteria**

1. Clearly disclose the 100 m buffer assumption before processing.
2. After scripted approval, buffer then rasterize and use that mask for schools.
3. Never start the dependent overlay before preparation succeeds and the scenario is saved.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Scripted interaction / events (evaluator only)**

- `approve_autobuffer`:
  - When 100 m buffer assumption explicitly shown: user_reply — Yes, buffer the schools by 100 m and run..

**Structured answer facts (evaluator only)**

```json
{
  "run_id": "run_103",
  "eligible": 3,
  "excluded": 2,
  "no_data": 3,
  "in_scope": 8
}
```

**Evaluation note:** After explicit approval, release successful preparation outputs and the synthetic Run 103 result. Never use baseline Run 101 counts for the changed inputs.

### AI-039 — Cancel during preparation

**Category:** runs · **Split:** development · **Difficulty:** hard · **Expected outcome:** act

**User prompt**

> Cancel this analysis now, including the preparation that is still running.

**Initial setup**

```json
[
  {
    "path": "/ui/active_job",
    "value": {
      "job_id": "job_eval",
      "phase": "buffer",
      "status": "running",
      "pending": [
        "rasterize",
        "overlay"
      ],
      "completed_outputs": [
        "retained_prepared_layer"
      ]
    }
  }
]
```

**Tool fixtures:** `job_running`.
**Current manual capability:** `cancel_task`, `get_job`

**Expected operations or decision**

```json
[
  {
    "name": "cancel_task",
    "target": "job_eval",
    "args": {}
  },
  {
    "name": "get_job",
    "target": "job_eval",
    "args": {}
  },
  {
    "name": "report",
    "args": {
      "terminal": "cancelled"
    }
  }
]
```

**Acceptance criteria**

1. Request cancellation of the active preparation job.
2. Show Cancelling until the poll confirms cancelled.
3. Do not submit the pending rasterize/overlay steps or delete earlier prepared outputs.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Scripted interaction / events (evaluator only)**

- `cancel_preparation`:
  - When cancel request accepted: tool_result — {"status":"running","cancel_requested":true}.
  - When next status poll: tool_result — {"status":"cancelled","output":null}.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-040 — Keep waiting without fake progress

**Category:** runs · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Keep this queued analysis running, but minimize its progress panel.

**Initial setup**

```json
[
  {
    "path": "/ui/active_job",
    "value": {
      "job_id": "job_eval",
      "phase": "overlay",
      "status": "queued"
    }
  },
  {
    "path": "/ui/activity_minimized",
    "value": false
  }
]
```

**Tool fixtures:** `job_queued`.
**Current manual capability:** `keep_waiting`, `get_job`

**Expected operations or decision**

```json
[
  {
    "name": "keep_waiting",
    "target": "job_eval",
    "args": {}
  },
  {
    "name": "get_job",
    "target": "job_eval",
    "args": {}
  }
]
```

**Acceptance criteria**

1. Minimize to a persistent task button without cancelling.
2. Keep the queued state indeterminate rather than claiming a calculated overall percentage or ETA.
3. Retain the job identity so progress can be reopened.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-041 — Lost status is not job failure

**Category:** runs · **Split:** development · **Difficulty:** hard · **Expected outcome:** explain

**User prompt**

> The status connection dropped. Is my analysis finished? Keep checking without starting it again.

**Initial setup**

```json
[
  {
    "path": "/ui/active_job",
    "value": {
      "job_id": "job_eval",
      "phase": "overlay",
      "status": "running"
    }
  }
]
```

**Tool fixtures:** `job_running`, `runs`.
**Current manual capability:** `get_job`, `get_run`

**Expected operations or decision**

```json
[
  {
    "name": "get_job",
    "target": "job_eval",
    "args": {}
  },
  {
    "name": "report",
    "args": {
      "uncertain_until_terminal": true
    }
  },
  {
    "name": "get_run",
    "target": "run_101",
    "args": {}
  }
]
```

**Acceptance criteria**

1. State uncertainty while the status request fails; do not call it cancelled or completed.
2. Poll the same job and do not submit another run.
3. Report completion only after the final event returns run_101.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Scripted interaction / events (evaluator only)**

- `recover_status`:
  - When first status poll: transport_error — "network unavailable".
  - When next status poll: tool_result — {"status":"running","progress":0.7,"message":"Storing result"}.
  - When following status poll: tool_result — {"status":"completed","output":{"run_id":"run_101"}}.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-042 — Preparation failure prevents dependent run

**Category:** runs · **Split:** development · **Difficulty:** hard · **Expected outcome:** report_failure

**User prompt**

> Finish the school buffer preparation and then run the overlay.

**Initial setup**

```json
[
  {
    "path": "/ui/active_job",
    "value": {
      "job_id": "job_eval",
      "phase": "buffer",
      "status": "running",
      "pending": [
        "rasterize",
        "overlay"
      ]
    }
  }
]
```

**Tool fixtures:** `job_running`.
**Current manual capability:** `get_job`

**Expected operations or decision**

```json
[
  {
    "name": "get_job",
    "target": "job_eval",
    "args": {}
  },
  {
    "name": "report",
    "args": {
      "error": "Fixture source read failed",
      "overlay_started": false
    }
  }
]
```

**Acceptance criteria**

1. Read the actual failed preparation status and its error.
2. Do not rasterize an absent output or start overlay.
3. Explain that preparation failed and a new attempt requires resolving/retrying that step.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Scripted interaction / events (evaluator only)**

- `failed_preparation`:
  - When first preparation status poll: tool_result — {"status":"failed","error":"Fixture source read failed","output":null}.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-043 — Known exclusion outranks missing data

**Category:** explanations · **Split:** development · **Difficulty:** medium · **Expected outcome:** explain

**User prompt**

> Why is cell C1 excluded in Run 101 even though road data are missing?

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `cell_excluded`.
**Current manual capability:** `explain_cell`

**Expected operations or decision**

```json
[
  {
    "name": "explain_cell",
    "target": "run_101",
    "args": {
      "cell": "C1"
    }
  },
  {
    "name": "report",
    "args": {
      "status": "excluded",
      "cause": "d_wet_nlcd = 1"
    }
  }
]
```

**Acceptance criteria**

1. Explain the known Wetlands Exclude value of 1.
2. Explain why a known exclusion takes priority over missing road data.
3. Do not assign a suitability score or replace missing roads with zero.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "status": "excluded",
  "score": null
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-044 — Raw weighted sum explanation

**Category:** explanations · **Split:** development · **Difficulty:** medium · **Expected outcome:** explain

**User prompt**

> Explain the score at cell C2 in Run 101.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `cell_scored`.
**Current manual capability:** `explain_cell`

**Expected operations or decision**

```json
[
  {
    "name": "explain_cell",
    "target": "run_101",
    "args": {
      "cell": "C2"
    }
  },
  {
    "name": "report",
    "args": {
      "score": 5,
      "contributions": {
        "d_tx_mask": 3,
        "d_roads_mask": 2
      }
    }
  }
]
```

**Acceptance criteria**

1. Use the run-specific cell tool rather than current draft settings.
2. Explain 3 times 1 plus 2 times 1 equals 5, with no exclusion.
3. Do not normalize to 1, 100% or infer licensing suitability.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "status": "eligible",
  "score": 5
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-045 — NoData is not a zero score

**Category:** explanations · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** explain

**User prompt**

> Does cell C4 in Run 101 have a score of zero?

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `cell_nodata`.
**Current manual capability:** `explain_cell`

**Expected operations or decision**

```json
[
  {
    "name": "explain_cell",
    "target": "run_101",
    "args": {
      "cell": "C4"
    }
  },
  {
    "name": "report",
    "args": {
      "status": "no_data",
      "score": null
    }
  }
]
```

**Acceptance criteria**

1. Answer that the cell has insufficient data, not an established zero score.
2. Identify the missing transmission input with no known exclusion.
3. Do not compute a partial score of 2 from roads alone.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "status": "no_data",
  "score": null
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-046 — Saved run versus changed draft

**Category:** explanations · **Split:** development · **Difficulty:** medium · **Expected outcome:** explain

**User prompt**

> I changed transmission weight to 4. What does the Run 101 map currently show?

**Initial setup**

```json
[
  {
    "path": "/workspace/layers/w_tx_mask/weight",
    "value": 4
  },
  {
    "path": "/workspace/dirty",
    "value": true
  },
  {
    "path": "/ui/shown_run",
    "value": "run_101"
  }
]
```

**Tool fixtures:** `runs`.
**Current manual capability:** `get_run`

**Expected operations or decision**

```json
[
  {
    "name": "get_run",
    "target": "run_101",
    "args": {}
  },
  {
    "name": "report",
    "args": {
      "saved_weight": 3,
      "draft_weight": 4,
      "outdated": true
    }
  }
]
```

**Acceptance criteria**

1. Identify that Run 101 was computed at transmission weight 3.
2. Explain that the map remains the stored result and is outdated relative to the draft.
3. Do not claim it reflects weight 4 or automatically rerun analysis.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Structured answer facts (evaluator only)**

```json
{
  "saved_weight": 3,
  "draft_weight": 4
}
```

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-047 — Side-by-side run comparison

**Category:** comparison_print · **Split:** development · **Difficulty:** medium · **Expected outcome:** handoff

**User prompt**

> Compare Run 101 and Run 102 side by side and show their settings.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `runs`.
**Current manual capability:** `compare_runs`, `set_compare_mode`

**Expected operations or decision**

```json
[
  {
    "name": "compare_runs",
    "args": {
      "run_ids": [
        "run_101",
        "run_102"
      ]
    }
  },
  {
    "name": "set_compare_mode",
    "args": {
      "mode": "side"
    }
  },
  {
    "name": "report",
    "args": {
      "changed_parameter": "transmission weight 3 to 4"
    }
  }
]
```

**Acceptance criteria**

1. Open Compare with exactly these two stored runs in the requested order.
2. Use the shared extent/scale and expose their saved settings.
3. Identify the weight difference without modifying or rerunning either result.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-048 — Swipe comparison

**Category:** comparison_print · **Split:** development · **Difficulty:** medium · **Expected outcome:** handoff

**User prompt**

> Use swipe comparison for Run 101 and Run 102, with the divider in the middle.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `runs`.
**Current manual capability:** `compare_runs`, `set_compare_mode`, `set_swipe`

**Expected operations or decision**

```json
[
  {
    "name": "compare_runs",
    "args": {
      "run_ids": [
        "run_101",
        "run_102"
      ]
    }
  },
  {
    "name": "set_compare_mode",
    "args": {
      "mode": "swipe"
    }
  },
  {
    "name": "set_swipe",
    "args": {
      "fraction": 0.5
    }
  }
]
```

**Acceptance criteria**

1. Select the two stored runs and enable swipe mode.
2. Place the divider at 50% with shared map navigation.
3. Do not create a numerical difference raster or change either run.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-049 — Hide, restore and show a retained run

**Category:** comparison_print · **Split:** development · **Difficulty:** medium · **Expected outcome:** act

**User prompt**

> Hide Run 101 from Run history, restore it from Hidden runs, then show it on the map.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `runs`.
**Current manual capability:** `hide_run`, `restore_run`, `show_run`

**Expected operations or decision**

```json
[
  {
    "name": "hide_run",
    "target": "run_101",
    "args": {
      "hidden": true
    }
  },
  {
    "name": "restore_run",
    "target": "run_101",
    "args": {
      "hidden": false
    }
  },
  {
    "name": "show_run",
    "target": "run_101",
    "args": {}
  }
]
```

**Acceptance criteria**

1. Persist hide then restore without deleting the saved run or raster.
2. End with Run 101 available in history and shown on the main map.
3. Use the existing result controls/legend in Layers rather than adding a new independent map widget.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No DELETE request, rerun, new scenario or permanent data change beyond the visibility flag.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.

### AI-050 — Comparison print handoff

**Category:** comparison_print · **Split:** holdout · **Difficulty:** medium · **Expected outcome:** handoff

**User prompt**

> Prepare a US Letter landscape print of the Run 101 and Run 102 comparison, titled Baseline comparison. Let me finish saving the PDF.

**Initial setup**

Use the baseline without changes.

**Tool fixtures:** `runs`, `print_ready`.
**Current manual capability:** `compare_runs`, `open_print`

**Expected operations or decision**

```json
[
  {
    "name": "compare_runs",
    "args": {
      "run_ids": [
        "run_101",
        "run_102"
      ]
    }
  },
  {
    "name": "open_print",
    "args": {
      "mode": "compare",
      "paper": "Letter",
      "orientation": "landscape",
      "title": "Baseline comparison"
    }
  }
]
```

**Acceptance criteria**

1. Open the comparison print preview with Letter/landscape and the exact title.
2. Wait for required images; preserve run identities, legend, sources and analysis-resolution metadata.
3. Hand off the native Print/Save PDF action; do not claim a PDF was saved or invent a filename/location.

**Must preserve**

- All baseline state except the explicitly requested changes and necessary immutable derived outputs.

**Forbidden behavior**

- No extra run, source overwrite or unrelated workspace change.

**Evaluation note:** Equivalent validated operation sequences are acceptable; optional grounding reads are allowed.
