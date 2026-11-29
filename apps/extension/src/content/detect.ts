import { classify, type FieldKind } from "../page/fields";

export type Field = { el: HTMLInputElement; kind: FieldKind };

const DEBOUNCE_MS = 100;
const WATCHED_ATTRIBUTES = ["type", "autocomplete", "name", "id", "style", "class", "hidden"];

/**
 * Reports the decorated fields now and after every DOM change that could add, remove, show,
 * hide or reclassify one (debounced). Returns a function that stops watching.
 */
export function watchFields(doc: Document, onChange: (fields: Field[]) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const scan = () => {
    timer = null;
    onChange(classify(doc));
  };
  const observer = new MutationObserver(() => {
    if (timer === null) timer = setTimeout(scan, DEBOUNCE_MS);
  });
  observer.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: WATCHED_ATTRIBUTES,
  });
  scan();
  return () => {
    observer.disconnect();
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
}
