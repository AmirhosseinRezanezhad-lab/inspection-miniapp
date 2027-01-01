export function rowOrder(row) {
  return typeof row.id === 'number' ? row.id : 2147483648 + row.localOrder;
}

export function targetFields(field, row) {
  return row.after ? { [field]: row.id, after: row.after } : { [field]: row.id, revision: row.revision };
}

function programDetails(body) {
  const date = body.date.replace(/[۰-۹]/g, digit => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))
    .replace(/[٠-٩]/g, digit => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit))
    .split('/').map((part, index) => index ? part.padStart(2, '0') : part).join('/');
  return { title: body.title, date, units: body.units, place: body.place, notes: body.notes };
}

export function project(snapshot, drafts, changes) {
  const data = structuredClone(snapshot);
  const redirects = new Map(drafts.filter(draft => draft.state === 'applied' && draft.recordId)
    .map(draft => [draft.id, draft.recordId]));
  const resolve = id => redirects.get(id) ?? id;
  const programs = new Map(data.programs.map(row => [row.id, row]));
  const items = new Map(data.items.map(row => [row.id, row]));
  for (const [localOrder, draft] of drafts.entries()) {
    const change = changes.get(draft.id);
    if (!change || (draft.state && draft.state !== 'pending')) continue;
    const { id, op, body } = change;
    const program = programs.get(resolve(body.program));
    const item = items.get(resolve(body.item));
    if (op === 'createProgram') {
      const row = { id, localOrder, ...programDetails(body), after: id };
      programs.set(id, row);
      continue;
    }
    if (op === 'editProgram' && program) Object.assign(program, programDetails(body), { after: id });
    if (op === 'addItem' && program) {
      items.set(id, {
        id, localOrder, program: program.id, kind: body.kind, category: body.category,
        detail: body.detail, notes: body.notes, owner: body.owner, links: [], after: id,
      });
      continue;
    }
    if (!item) continue;
    if (op === 'editItem') {
      Object.assign(item, { category: body.category, detail: body.detail, notes: body.notes, after: id });
    } else if (op === 'assignOwner') {
      Object.assign(item, { owner: body.owner, after: id });
    } else if (op === 'addLink') {
      if (!item.links.includes(body.link)) item.links.push(body.link);
      item.after = id;
    } else if (op === 'replaceLink') {
      const index = item.links.indexOf(body.previousLink);
      if (index >= 0) item.links[index] = body.link;
      item.after = id;
    }
  }
  data.programs = [...programs.values()];
  data.items = [...items.values()];
  return { data, resolve };
}
