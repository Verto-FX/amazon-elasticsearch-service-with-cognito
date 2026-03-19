// Copyright 2020 Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
const { defaultProvider } = require('@aws-sdk/credential-provider-node');
const { SignatureV4 } = require('@smithy/signature-v4');
const { Sha256 } = require('@aws-crypto/sha256-js');
const { HttpRequest } = require('@smithy/protocol-http');
const { NodeHttpHandler } = require('@smithy/node-http-handler');

const region = process.env.REGION;
const domain = process.env.DOMAIN;

// Create signer and client once at module level
const signer = new SignatureV4({
  credentials: defaultProvider(),
  region,
  service: 'es',
  sha256: Sha256,
});
const httpClient = new NodeHttpHandler();

function handleSuccess(response) {
  if (response.status >= 200 && response.status < 300) {
    console.log("Successful request:", response);
  } else {
    throw new Error("Request failed: " + JSON.stringify(response));
  }
}

exports.handler = async function (event, _context) {
  console.log({ event });

  const requestType = event.RequestType;

  if (requestType === "Create" || requestType === "Update") {
    const requests = event.ResourceProperties.requests;
    // run the promises sequentially
    var requestSuccessful = true;
    await requests.reduce(async (previousPromise, request) => {
      console.log({ request })
      return previousPromise
        .then(_result => { return sendDocument(request.method, request.path, request.body, request.securitytenant, request.filename) })
        .then(handleSuccess);
    }, Promise.resolve())
      .catch(error => {
        console.log({ error });
        requestSuccessful = false;
      });

    if (!requestSuccessful) {
      throw new Error("One of the requests failed, see logs");
    }
  }
};

/**
 * Derived from https://github.com/awsdocs/amazon-elasticsearch-service-developer-guide/blob/master/doc_source/es-request-signing.md#node
 */
async function sendDocument(httpMethod, path, document, securitytenant, filename) {
  console.log({ httpMethod, path, document });

  // Split path from query string so SignatureV4 canonicalises them correctly
  const url = new URL(`https://${domain}/${path}`);
  const query = {};
  url.searchParams.forEach((value, key) => { query[key] = value; });

  const headers = { host: domain };

  // if this is a kibana request add a xsrf header
  if (path.startsWith('_plugin/kibana/')) {
    headers['kbn-xsrf'] = 'kibana';
  }

  if (typeof securitytenant === 'string') {
    headers['securitytenant'] = securitytenant;
  }

  const payload = [];

  if (typeof filename === 'string') {
    const boundary = '----MyBoundary';
    headers['content-type'] = `multipart/form-data; boundary=${boundary}`;
    payload.push(
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      `Content-Type: application/octet-stream`,
      '',
      document,
      '',
      `--${boundary}--`
    );
  } else {
    headers['content-type'] = 'application/json';
    if (typeof document === 'string') {
      payload.push(document);
    } else if (typeof document === 'object') {
      payload.push(JSON.stringify(document));
    }
  }

  const body = payload.join('\r\n');
  headers['content-length'] = String(Buffer.byteLength(body));

  // Build the HttpRequest that will be both signed and sent — no divergence possible
  const httpRequest = new HttpRequest({
    method: httpMethod,
    protocol: 'https:',
    hostname: domain,
    port: 443,
    path: url.pathname,
    query,
    headers,
    body,
  });

  const signedRequest = await signer.sign(httpRequest);
  const { response } = await httpClient.handle(signedRequest);

  const responseBody = await new Promise((resolve, reject) => {
    let data = '';
    response.body.on('data', chunk => { data += chunk; });
    response.body.on('end', () => resolve(data));
    response.body.on('error', reject);
  });

  return { status: response.statusCode, body: responseBody };
}
