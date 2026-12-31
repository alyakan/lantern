import { useId, type ReactNode } from "react";

/**
 * A group of choices in Settings: its name as a line of text, then the choices. Not a <legend>, which WebKit draws on the
 * fieldset's top border (here the hairline between two rows).
 */
export function ChoiceGroup({ label, disabled, children }: { label: string; disabled?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <fieldset className="general-choices" aria-labelledby={id} disabled={disabled}>
      <div id={id} className="general-choices-label">
        {label}
      </div>
      <div className="general-choice-row">{children}</div>
    </fieldset>
  );
}
