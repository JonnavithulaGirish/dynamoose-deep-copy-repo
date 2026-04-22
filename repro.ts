/**
 * Standalone reproducer for the dynamoose v4+ `utils.deep_copy` issue where a
 * shared (non-circular) object reference is dropped when it appears in more
 * than one place in the same item (e.g. `billingAddress` and `shippingAddress`
 * set to the same `address` object).
 *
 * This repro is for **dynamoose v4** (`4.1.5+`) and is intentionally isolated
 * from the monorepo's yarn workspaces — it has its own `package.json` and uses
 * a plain install, so you do NOT have to worry about which dynamoose version
 * the rest of the workspace resolves.
 *
 * ## Run with npm
 *
 *   cd dynamoose-deep-copy-repo
 *   npm install
 *   npm run repro
 *
 * ## Run with yarn
 *
 *   cd dynamoose-deep-copy-repo
 *   yarn install
 *   yarn repro
 *
 * No live DynamoDB needed — we use { return: "request" } so dynamoose only
 * builds the request payload, never sends it.
 *
 * **Expected (correct) output:** every order has BOTH `billingAddress` and
 * `shippingAddress` populated.
 *
 * **Actual output on `dynamoose@4.1.5`:** `shippingAddress` is silently
 * `undefined` for every order.
 */
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import * as dynamoose from 'dynamoose';

const { version: dynamooseVersion } = require('dynamoose/package.json') as {
  version: string;
};
if (!dynamooseVersion.startsWith('4.')) {
  console.error(
    [
      "This script reproduces a bug in dynamoose v4's utils.deep_copy.",
      `Resolved dynamoose is ${dynamooseVersion} at ${require.resolve(
        'dynamoose',
      )}.`,
      `Install v4 in this directory only:\n  cd ${__dirname}\n  npm install   (or: yarn install)\n  npm run repro (or: yarn repro)\n`,
    ].join('\n'),
  );
  process.exit(1);
}

// Required so dynamoose has a configured client; the URL is never reached
// because we use { return: "request" } below.
dynamoose.aws.ddb.local('http://127.0.0.1:65535');

interface Address {
  line1: string;
  city: string;
  country: string;
}

interface Order {
  id: string;
  customerId: string;
  total: number;
  billingAddress: Address;
  shippingAddress: Address;
}

const schema = new dynamoose.Schema({
  id: { type: String, hashKey: true },
  customerId: { type: String, required: true },
  total: { type: Number, required: true },
  billingAddress: {
    type: Object,
    schema: {
      line1: { type: String },
      city: { type: String },
      country: { type: String },
    },
  },
  shippingAddress: {
    type: Object,
    schema: {
      line1: { type: String },
      city: { type: String },
      country: { type: String },
    },
  },
});

const OrderModel = dynamoose.model('Order', schema, {
  create: false,
  waitForActive: false,
});

async function main(): Promise<void> {
  // Common case: customer reused the same address for billing and shipping,
  // so the application code reuses ONE `address` object for both fields.
  const address: Address = {
    line1: '1 Infinite Loop',
    city: 'Cupertino',
    country: 'US',
  };

  const orders: Order[] = [
    {
      id: 'o1',
      customerId: 'c1',
      total: 100,
      billingAddress: address,
      shippingAddress: address,
    },
    {
      id: 'o2',
      customerId: 'c2',
      total: 200,
      billingAddress: address,
      shippingAddress: address,
    },
  ];

  // dynamoose's typings for `return: "request"` are loose; cast for clarity.
  const req = (await OrderModel.batchPut(orders, {
    return: 'request',
  } as never)) as {
    RequestItems: Record<
      string,
      Array<{ PutRequest: { Item: Record<string, AttributeValue> } }>
    >;
  };

  const tableName = Object.keys(req.RequestItems)[0];
  const writes = req.RequestItems[tableName];

  console.log(
    '=== Decoded PutRequest.Item that dynamoose would send to DynamoDB ===\n',
  );

  writes.forEach((w, i) => {
    // unmarshall converts a DynamoDB AttributeValue tree (S/N/M/L/...) back
    // to a plain JS object. This is exactly what the SDK does on the read path.
    const decoded = unmarshall(w.PutRequest.Item) as Partial<Order>;
    console.log(`order[${i}] id=${decoded.id}`);
    console.log('  billingAddress  =', decoded.billingAddress);
    console.log('  shippingAddress =', decoded.shippingAddress);
    console.log('');
  });

  console.log('=== Sanity checks on the original input ===');
  console.log(
    'Same reference?         ',
    orders[0].billingAddress === orders[0].shippingAddress,
  );
  console.log(
    'Original input intact?  ',
    JSON.stringify(orders[0].shippingAddress) === JSON.stringify(address),
  );

  console.log('\n=== utils.deep_copy directly (no model) ===');
  const deepCopy = require('dynamoose/dist/utils/deep_copy').default as <T>(
    input: T,
  ) => T;
  const order = {
    id: 'o1',
    billingAddress: address,
    shippingAddress: address,
  };
  console.log('deep_copy result:', deepCopy(order));
}

main().catch((err) => {
  console.error('Reproducer failed unexpectedly:', err);
  process.exit(1);
});
