Components for `tests/unit/publish-registry.test.ts`, the folder `antheo-morph publish` is run on. `PressButton.tsx` and
`ui/SpringCard.tsx` are copies of `../components/` (clean on every web target); `ui/HoverTile.tsx` is ours and, like
SpringCard, needs the motion helper file, which publish then writes once as a shared item; `Stamp.tsx` is a class
component (a copy of `../components/AssistStamp.tsx`), which morph refuses on every web target.
