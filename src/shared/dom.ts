/** The element with this id, which must exist and be of the given type. */
export function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`#${id} is missing or not a ${type.name}`);
  return el;
}

export const button = (id: string) => byId(id, HTMLButtonElement);
export const select = (id: string) => byId(id, HTMLSelectElement);
export const input = (id: string) => byId(id, HTMLInputElement);
export const element = (id: string) => byId(id, HTMLElement);
