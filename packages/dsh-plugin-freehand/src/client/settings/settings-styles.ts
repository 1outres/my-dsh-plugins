export const SETTINGS_CSS = `
[data-freehand-plugin] .fh-set {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
[data-freehand-plugin] .fh-set-section {
  min-width: 0;
  padding: 16px 0 4px;
}
[data-freehand-plugin] .fh-set-section + .fh-set-section {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
[data-freehand-plugin] .fh-set-heading {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
[data-freehand-plugin] .fh-set-disclosure {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
[data-freehand-plugin] .fh-set-disclosure svg {
  color: var(--dsw-alias-label-tertiary);
  transform: rotate(-90deg);
  transition: transform 120ms ease;
}
[data-freehand-plugin] .fh-set-disclosure[aria-expanded="true"] svg {
  transform: none;
}
[data-freehand-plugin] .fh-set-disclosure:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
  border-radius: var(--dsw-radius-sm);
}
[data-freehand-plugin] .fh-set-fields {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
[data-freehand-plugin] .fh-set-fields > * + * {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
[data-freehand-plugin] .fh-set-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 0;
  min-width: 0;
}
[data-freehand-plugin] .fh-set-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-height: 34px;
  min-width: 0;
}
[data-freehand-plugin] .fh-set-label {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
[data-freehand-plugin] .fh-set-control {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  min-width: 0;
  max-width: 100%;
}
[data-freehand-plugin] .fh-set-unit {
  flex: none;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
}
[data-freehand-plugin] .fh-set-number {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 34px;
  padding: 0 12px 0 0;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
}
[data-freehand-plugin] .fh-set-number:focus-within {
  border-color: var(--dsw-alias-state-business-primary);
}
[data-freehand-plugin] .fh-set-number[data-invalid] {
  border-color: var(--dsw-alias-state-error-primary);
}
[data-freehand-plugin] .fh-set-number-input {
  box-sizing: border-box;
  width: 120px;
  min-width: 0;
  height: 100%;
  padding: 0 0 0 12px;
  border: none;
  outline: none;
  background: none;
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--dsw-alias-label-primary);
}
[data-freehand-plugin] .fh-set-number-input:disabled,
[data-freehand-plugin] .fh-set-text-input:disabled {
  color: var(--dsw-alias-label-tertiary);
}
[data-freehand-plugin] .fh-set-text-input {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  color: var(--dsw-alias-label-primary);
}
[data-freehand-plugin] .fh-set-text-input:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-state-business-primary);
}
[data-freehand-plugin] .fh-set-link {
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  text-decoration: underline;
  cursor: pointer;
}
[data-freehand-plugin] .fh-set-status,
[data-freehand-plugin] .fh-set-invalid {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
[data-freehand-plugin] .fh-set-invalid {
  color: var(--dsw-alias-state-error-primary);
}
[data-freehand-plugin] .fh-set-select-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
[data-freehand-plugin] .fh-set-select-anchor {
  min-width: 0;
  max-width: 100%;
}
[data-freehand-plugin] .fh-set-select {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 180px;
  max-width: 100%;
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background-color: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
[data-freehand-plugin] .fh-set-select:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-state-business-primary);
}
[data-freehand-plugin] .fh-set-select:disabled {
  color: var(--dsw-alias-label-tertiary);
  cursor: default;
}
@media (hover: hover) {
  [data-freehand-plugin] .fh-set-select:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
[data-freehand-plugin] .fh-set-select-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-freehand-plugin] .fh-set-models {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  overflow: hidden;
}
[data-freehand-plugin] .fh-set-models:empty {
  display: none;
}
[data-freehand-plugin] .fh-set-model {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 6px 6px 6px 12px;
  box-sizing: border-box;
}
[data-freehand-plugin] .fh-set-model + .fh-set-model {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
[data-freehand-plugin] .fh-set-model-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
[data-freehand-plugin] .fh-set-model-name {
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
[data-freehand-plugin] .fh-set-model-route {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
  overflow-wrap: anywhere;
}
[data-freehand-plugin] .fh-set-icon-button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: none;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
[data-freehand-plugin] .fh-set-icon-button:disabled {
  cursor: default;
  opacity: 0.4;
}
@media (hover: hover) {
  [data-freehand-plugin] .fh-set-icon-button:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}
[data-freehand-plugin] .fh-set-icon-button:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
[data-freehand-plugin] .fh-set-model-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
[data-freehand-plugin] .fh-set-catalog-error {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-error-primary);
}
[data-freehand-plugin] .fh-set-textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 88px;
  padding: 8px 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
  resize: vertical;
}
[data-freehand-plugin] .fh-set-textarea:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-state-business-primary);
}
[data-freehand-plugin] .fh-set-textarea[aria-invalid="true"] {
  border-color: var(--dsw-alias-state-error-primary);
}
[data-freehand-plugin] .fh-set-conflict {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin: 4px 0 8px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
@media (pointer: coarse) {
  [data-freehand-plugin] .fh-set-textarea,
  [data-freehand-plugin] .fh-set-number-input,
  [data-freehand-plugin] .fh-set-text-input {
    font-size: 16px;
  }
}
`
