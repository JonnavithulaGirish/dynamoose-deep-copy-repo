# dynamoose-deep-copy-repo

Standalone reproducer for a [dynamoose](https://github.com/dynamoose/dynamoose) **v4** bug where `utils.deep_copy` silently drops nested object properties when the same JavaScript object reference appears in more than one place in an item — for example, an `Order` whose `billingAddress` and `shippingAddress` are set to the same `address` object.

The original input is **not** mutated; the request payload that dynamoose builds and sends to DynamoDB is missing fields.

## Affected versions

- `dynamoose@>=4.0.0` (regression introduced by [dynamoose/dynamoose#1673](https://github.com/dynamoose/dynamoose/pull/1673)).
- Pinned to `4.1.5` here, but the bug reproduces on every release in the v4 line.

## Run

No live DynamoDB is needed — the script uses `{ return: "request" }` so dynamoose only constructs the request payload, never sends it.

### Run with yarn

```bash
yarn install
yarn repro
```

## Expected output

Both orders should have `billingAddress` **and** `shippingAddress` populated:

```
order[0] id=o1
  billingAddress  = { line1: '1 Infinite Loop', city: 'Cupertino', country: 'US' }
  shippingAddress = { line1: '1 Infinite Loop', city: 'Cupertino', country: 'US' }

order[1] id=o2
  billingAddress  = { line1: '1 Infinite Loop', city: 'Cupertino', country: 'US' }
  shippingAddress = { line1: '1 Infinite Loop', city: 'Cupertino', country: 'US' }
```

## Actual output on `dynamoose@4.1.5`

```
order[0] id=o1
  billingAddress  = { line1: '1 Infinite Loop', city: 'Cupertino', country: 'US' }
  shippingAddress = undefined

order[1] id=o2
  billingAddress  = { line1: '1 Infinite Loop', city: 'Cupertino', country: 'US' }
  shippingAddress = undefined

=== Sanity checks on the original input ===
Same reference?          true
Original input intact?   true

=== utils.deep_copy directly (no model) ===
deep_copy result: {
  id: 'o1',
  billingAddress: { line1: '1 Infinite Loop', city: 'Cupertino', country: 'US' }
}
```

`shippingAddress` is silently omitted from the `PutRequest.Item` for **every** order in the batch. The same drop happens through `Model.create` and the two-arg form of `Model.update`. The original `orders` input is untouched (`orders[0].billingAddress === orders[0].shippingAddress` is still `true` after the call) — only the deep copy that becomes the wire payload is missing the field.

The end of the script also calls `utils.deep_copy` directly with no model attached to confirm the bug originates in the copier itself, not anywhere downstream.
                                                                                                                                |

## Other shapes that trigger the same bug

The bug requires both:
- a shared object reference, and 
- the shared sub-tree to contain at least one object property. 

Examples that hit it in real codebases:
- An `Order` where the customer reused one address for billing and shipping.
- An audit-style record where `createdBy` and `updatedBy` are set to the same `user` object.
- A `batchPut` whose items each carry the same shared `metadata` blob, used at two sibling keys (e.g. `metadata` and `enrichedMetadata`).
- Any code path that builds an item via `{ ...base, foo: shared, bar: shared }` where `shared` is a sub-object built once and used twice.
