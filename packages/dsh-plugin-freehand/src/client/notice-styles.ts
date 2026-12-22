export const NOTICE_CSS = `
[data-freehand-plugin] .fh-notice-dock {
  box-sizing: border-box;
  flex: none;
  width: calc(
    100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) -
      var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset)
  );
  max-width: calc(
    var(--dsh-composer-card-max-width) - var(--dsh-composer-dock-inset) -
      var(--dsh-composer-dock-inset)
  );
  margin: 0 auto calc(0px - var(--dsh-composer-stack-gap) - 3px);
  padding: 0 var(--dsh-composer-dock-inset);
}
[data-freehand-plugin] .fh-notice {
  position: relative;
  isolation: isolate;
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 7px 6px 10px 12px;
  border-radius: var(--dsw-radius-lg) var(--dsw-radius-lg) 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
[data-freehand-plugin] .fh-notice::before {
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: inherit;
  background: var(--dsw-specific-menu);
  backdrop-filter: var(--dsw-menu-backdrop-filter);
  content: "";
  pointer-events: none;
}
[data-freehand-plugin] .fh-notice::after {
  position: absolute;
  inset: 0;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-bottom: none;
  border-radius: inherit;
  content: "";
  pointer-events: none;
}
[data-freehand-plugin] .fh-notice-icon {
  flex: none;
  margin-top: 2px;
  color: var(--dsw-alias-state-business-primary);
}
[data-freehand-plugin] .fh-notice[data-kind="warning"] .fh-notice-icon {
  color: var(--dsw-alias-label-tertiary);
}
[data-freehand-plugin] .fh-notice-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-freehand-plugin] .fh-notice-close {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-top: -1px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-caption);
  cursor: pointer;
}
@media (hover: hover) {
  [data-freehand-plugin] .fh-notice-close:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}
[data-freehand-plugin] .fh-notice-close:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
`
