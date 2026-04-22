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

  // BatchPut returns the request payload that dynamoose would send to DynamoDB.
  const req = await OrderModel.batchPut(orders, {
    return: 'request',
  });

  const tableName = Object.keys(req.RequestItems ?? [])[0];
  const writes = req.RequestItems?.[tableName];

  // Verify the original input to dynamoose is intact.
  console.log('=== Sanity checks on the original input to dynamoose ===');
  console.log(
    'Same reference?         ',
    orders[0].billingAddress === orders[0].shippingAddress,
  );
  console.log(
    'Original input intact?  ',
    JSON.stringify(orders[0].shippingAddress) === JSON.stringify(address),
  );

  // verify the input sent by dynamoose to DynamoDB is as expected.
  console.log(
    '=== Decoded PutRequest.Item that dynamoose would send to DynamoDB ===\n',
  );

 (writes?? []).forEach((w, i) => {
    // unmarshall converts a DynamoDB AttributeValue tree (S/N/M/L/...) back
    // to a plain JS object. This is exactly what the SDK does on the read path.
    const decoded = unmarshall(w.PutRequest?.Item ?? {}) as Partial<Order>;
    console.log(`order[${i}] id=${decoded.id}`);
    console.log('  billingAddress  =', decoded.billingAddress);
    console.log('  shippingAddress =', decoded.shippingAddress);
    console.log('');
  });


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
