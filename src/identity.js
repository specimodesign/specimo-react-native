/**
 * DSGN-316: tells Specimo which design-system component an element is. Put the result in `testID`:
 *
 *   <Pressable testID={specimoId('button', 'primary', 'submit')} />   // "submit@button:primary"
 *
 * Imports then place a real component instance (with its variant) and shipped-parity checks know which component
 * to compare against. `id` is the element's own id, when it has one that tests or Specimo screens refer to.
 */
const KEY = /^[a-z0-9][a-z0-9-]*$/;

export function specimoId(component, variant, id) {
  if (typeof component !== 'string' || !KEY.test(component)) throw new Error(`specimoId: component "${component}" must be a Specimo component key (lowercase letters, digits and dashes)`);
  if (variant != null && (typeof variant !== 'string' || !KEY.test(variant))) throw new Error(`specimoId: variant "${variant}" must use lowercase letters, digits and dashes`);
  return `${id ?? ''}@${component}${variant ? `:${variant}` : ''}`;
}
