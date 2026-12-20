# Portfolio Intelligence visual and interaction guide

Extend the [compact portfolio](../2026-10-04-ui-presentation/README.md) inside
Portfolio View. Keep the three workspace tabs, selection by profile and scope,
and the holding inspector. Public research may be read without selecting a
holding. Keep a source candidate separate until identity is confirmed.

| Rule | Reason | Implementation |
| --- | --- | --- |
| Use the existing dark surface, 8 px radius and tabular figures. Give the active view an outline and pressed state. | A dense panel needs stable orientation and aligned numbers. | `src/styles.css`, `src/intelligence.css` |
| Keep financial evidence dated, show currency codes and use a dash for missing values. Keep unavailable rows visible. | A gap must look different from a measured zero. | `src/intelligence.js` |
| Pair blue solid A and green dashed B with an annual values table. | The chart remains understandable without colour. | `src/intelligence-simulator.js` and its CSS |
| Put the thesis, counterargument and evidence test together. Link the dated sources. | Readers can check an interpretation without losing the holding. | `src/intelligence-research.js` and its CSS |
| Use signed coefficients in the heatmap, break lines at missing observations and provide keyboard sliders with numerical tables. | A gap must not imply an observed path. | `src/intelligence-history.js` and its CSS |

Check standalone and Yogi OS layouts at 320 CSS px, tablet and desktop widths.
Allow horizontal scroll inside tables. The document should fit the viewport.
Test keyboard entry from the inspector, A/B inputs, filters, source navigation
and a profile switch with a request pending. Retain only synthetic media.
