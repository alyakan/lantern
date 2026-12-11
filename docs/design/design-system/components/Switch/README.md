# Switch

An on/off toggle for a setting that takes effect at once, at the trailing edge of a settings row.

- Off is `track`; on is `green`, as iOS and the Mac do. A switch is a setting, not a choice of yours, so it is never saffron.
- The row's label names the setting ("A turn finishes", "Keep my Mac awake while Claude works"); the switch is linked to it with `aria-labelledby` and carries `role="switch"` and `aria-checked`. A hint under the label says what it does when that is not obvious.
- Don't use a switch for a choice that needs a Save step; use a select or a lit choice instead.
