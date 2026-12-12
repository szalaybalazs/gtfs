import { GraphQLError, Kind, type ASTVisitor, type SelectionSetNode, type ValidationContext } from "graphql";

/** How deep a query may nest: the apps' deepest is 6 (trip → stops → stop → station → routes → routeId) */
export const MAX_DEPTH = 8;
/** How many fields a query may ask for, fragments written out: the apps' largest has about 30 */
export const MAX_FIELDS = 200;

/**
 * Validation rule for the public API. The schema has cycles (Stop → Route → Direction → Stop …), so without a limit one
 * request can nest, or repeat a costly field under aliases, until the timeout. Introspection is left alone: it nests
 * deeper and reads only the schema.
 */
export const queryLimits = (context: ValidationContext): ASTVisitor => {
  // Per fragment, so one spread many times is walked once
  const fragments = new Map<string, { depth: number; fields: number }>();
  const measure = (set: SelectionSetNode | undefined, open: string[]): { depth: number; fields: number } => {
    let depth = 0, fields = 0;
    for (const sel of set?.selections ?? []) {
      let inner = { depth: 0, fields: 0 };
      if (sel.kind === Kind.FIELD) {
        if (sel.name.value === "__schema" || sel.name.value === "__type") continue;
        const below = measure(sel.selectionSet, open);
        inner = { depth: 1 + below.depth, fields: 1 + below.fields };
      } else if (sel.kind === Kind.INLINE_FRAGMENT) inner = measure(sel.selectionSet, open);
      else {
        const name = sel.name.value;
        // A fragment that spreads itself is another rule's error
        if (open.includes(name)) continue;
        let known = fragments.get(name);
        if (!known) fragments.set(name, (known = measure(context.getFragment(name)?.selectionSet, [...open, name])));
        inner = known;
      }
      depth = Math.max(depth, inner.depth);
      fields += inner.fields;
    }
    return { depth, fields };
  };
  return {
    OperationDefinition(node) {
      const { depth, fields } = measure(node.selectionSet, []);
      if (depth > MAX_DEPTH)
        context.reportError(new GraphQLError(`The query nests ${depth} levels deep; the limit is ${MAX_DEPTH}`, { nodes: node }));
      if (fields > MAX_FIELDS)
        context.reportError(new GraphQLError(`The query asks for ${fields} fields; the limit is ${MAX_FIELDS}`, { nodes: node }));
    },
  };
};
