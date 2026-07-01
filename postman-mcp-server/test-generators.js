/**
 * Helpers that generate Postman test scripts (pm.test blocks)
 * and OAuth2 / bearer-token pre-request scripts.
 */

// ── Test script generators ──

export function statusCodeTest(expectedStatus = 200) {
  return `pm.test("Status code is ${expectedStatus}", function () {
    pm.response.to.have.status(${expectedStatus});
});`;
}

export function responseTimeTest(maxMs = 2000) {
  return `pm.test("Response time < ${maxMs}ms", function () {
    pm.expect(pm.response.responseTime).to.be.below(${maxMs});
});`;
}

export function jsonBodyFieldTests(fields) {
  return fields
    .map(
      (f) =>
        `pm.test("Body has field '${f.name}'${f.type ? ` of type ${f.type}` : ""}", function () {
    var json = pm.response.json();
    pm.expect(json).to.have.property("${f.name}");${
          f.type
            ? `\n    pm.expect(typeof json.${f.name}).to.eql("${f.type}");`
            : ""
        }
});`
    )
    .join("\n\n");
}

export function headerTest(headerName, expectedValue) {
  const valCheck = expectedValue
    ? `\n    pm.expect(pm.response.headers.get("${headerName}")).to.include("${expectedValue}");`
    : "";
  return `pm.test("Has header '${headerName}'", function () {
    pm.response.to.have.header("${headerName}");${valCheck}
});`;
}

export function notEmptyArrayTest(path = "") {
  const accessor = path ? `.${path}` : "";
  return `pm.test("Response array is not empty", function () {
    var json = pm.response.json();
    pm.expect(json${accessor}).to.be.an("array").that.is.not.empty;
});`;
}

export function jsonSchemaTest(schema) {
  const s = JSON.stringify(schema);
  return `pm.test("Response matches JSON schema", function () {
    pm.response.to.have.jsonBody();
    const schema = ${s};
    pm.expect(tv4.validate(pm.response.json(), schema)).to.be.true;
});`;
}

// ── Deep / meaningful test generators ──

export function idConsistencyTest() {
  return `pm.test("Resource ID is present and consistent", function () {
    var json = pm.response.json();
    var id = json.id || json._id || json.uid;
    pm.expect(id).to.exist;
    pm.expect(id.toString()).to.have.length.above(0);
});`;
}

export function paginationTest() {
  return `pm.test("Pagination metadata is valid", function () {
    var json = pm.response.json();
    if (json.total !== undefined) {
        pm.expect(json.total).to.be.a("number").and.to.be.at.least(0);
    }
    if (json.page !== undefined) {
        pm.expect(json.page).to.be.a("number").and.to.be.at.least(1);
    }
    if (json.limit !== undefined || json.per_page !== undefined) {
        var limit = json.limit || json.per_page;
        pm.expect(limit).to.be.a("number").and.to.be.above(0);
    }
    var items = json.data || json.items || json.results;
    if (Array.isArray(items) && json.total !== undefined) {
        pm.expect(items.length).to.be.at.most(json.total);
    }
});`;
}

export function createResponseTest(sentBody) {
  const checks = Object.keys(sentBody)
    .filter((k) => typeof sentBody[k] !== "object")
    .map((k) => `    pm.expect(json.${k}).to.eql(sentBody.${k});`)
    .join("\n");
  return `pm.test("Created resource reflects submitted data", function () {
    var json = pm.response.json();
    var sentBody = ${JSON.stringify(sentBody)};
${checks}
});

pm.test("Created resource has server-generated fields", function () {
    var json = pm.response.json();
    var id = json.id || json._id || json.uid;
    pm.expect(id).to.exist;
    var ts = json.created_at || json.createdAt || json.timestamp;
    if (ts) pm.expect(new Date(ts).getTime()).to.be.above(0);
});`;
}

export function updateResponseTest(sentBody) {
  const checks = Object.keys(sentBody)
    .filter((k) => typeof sentBody[k] !== "object")
    .map((k) => `    pm.expect(json.${k}).to.eql(sentBody.${k});`)
    .join("\n");
  return `pm.test("Updated resource reflects changes", function () {
    var json = pm.response.json();
    var sentBody = ${JSON.stringify(sentBody)};
${checks}
});

pm.test("Updated resource preserves identity", function () {
    var json = pm.response.json();
    var id = json.id || json._id || json.uid;
    pm.expect(id).to.exist;
});`;
}

export function deleteResponseTest() {
  return `pm.test("Delete response confirms removal", function () {
    var code = pm.response.code;
    if (code === 204) {
        pm.expect(pm.response.text()).to.have.length(0);
    } else if (code === 200) {
        var json = pm.response.json();
        var msg = json.message || json.status || json.deleted;
        pm.expect(msg).to.exist;
    }
});`;
}

export function errorResponseTest(expectedStatus) {
  return `pm.test("Error response has structured error body", function () {
    pm.response.to.have.status(${expectedStatus});
    var json = pm.response.json();
    var errField = json.error || json.message || json.detail || json.errors;
    pm.expect(errField).to.exist;
});`;
}

export function noSensitiveDataTest(sensitiveFields = ["password", "secret", "token", "ssn", "credit_card"]) {
  const fieldList = JSON.stringify(sensitiveFields);
  return `pm.test("Response does not leak sensitive data", function () {
    var body = pm.response.text();
    var sensitive = ${fieldList};
    sensitive.forEach(function (field) {
        // Only flag if the field has an actual value (not a reference/label)
        var regex = new RegExp('"' + field + '"\\\\s*:\\\\s*"[^"]{3,}"', 'i');
        pm.expect(body).to.not.match(regex, "Response should not contain " + field);
    });
});`;
}

export function listItemConsistencyTest(requiredFields = []) {
  const fieldChecks = requiredFields
    .map((f) => `            pm.expect(item).to.have.property("${f.name}");`)
    .join("\n");
  return `pm.test("All items in list have consistent structure", function () {
    var json = pm.response.json();
    var items = Array.isArray(json) ? json : (json.data || json.items || json.results || []);
    pm.expect(items).to.be.an("array");
    if (items.length > 0) {
        var keys = Object.keys(items[0]);
        items.forEach(function (item, i) {
            pm.expect(Object.keys(item)).to.have.members(keys,
                "Item at index " + i + " has different keys than first item");
${fieldChecks}
        });
    }
});`;
}

export function chainingTest(varName, jsonPath) {
  return `// Chain: store value for downstream requests
var json = pm.response.json();
var val = json.${jsonPath};
if (val) {
    pm.environment.set("${varName}", val);
    console.log("Stored ${varName}=" + val);
}`;
}

/**
 * Builds a full test script from an options object.
 * Automatically adds deeper assertions based on HTTP method context.
 */
export function buildTestScript(opts = {}) {
  const parts = [];

  if (opts.statusCode !== undefined) parts.push(statusCodeTest(opts.statusCode));
  if (opts.maxResponseTime) parts.push(responseTimeTest(opts.maxResponseTime));
  if (opts.contentType) parts.push(headerTest("Content-Type", opts.contentType));
  if (opts.requiredFields) parts.push(jsonBodyFieldTests(opts.requiredFields));
  if (opts.arrayPath !== undefined) parts.push(notEmptyArrayTest(opts.arrayPath));
  if (opts.jsonSchema) parts.push(jsonSchemaTest(opts.jsonSchema));

  // Deep assertions based on method
  if (opts.method === "GET" && opts.isList) {
    parts.push(listItemConsistencyTest(opts.requiredFields));
    if (opts.paginated) parts.push(paginationTest());
  }
  if (opts.method === "GET" && !opts.isList) {
    parts.push(idConsistencyTest());
  }
  if (opts.method === "POST" && opts.body) {
    parts.push(createResponseTest(opts.body));
  }
  if ((opts.method === "PUT" || opts.method === "PATCH") && opts.body) {
    parts.push(updateResponseTest(opts.body));
  }
  if (opts.method === "DELETE") {
    parts.push(deleteResponseTest());
  }
  if (opts.statusCode >= 400) {
    parts.push(errorResponseTest(opts.statusCode));
  }
  if (opts.checkSensitiveData) {
    parts.push(noSensitiveDataTest(opts.sensitiveFields));
  }
  if (opts.chainVar && opts.chainPath) {
    parts.push(chainingTest(opts.chainVar, opts.chainPath));
  }

  if (opts.custom) parts.push(opts.custom);
  return parts.join("\n\n");
}

// ── Auth script generators ──

export function oauth2PreRequestScript({ tokenUrl, clientId, clientSecret, scope, grantType = "client_credentials" }) {
  return `// OAuth2 ${grantType} — fetches token and sets bearer header
const tokenUrl = "${tokenUrl}";
const clientId = pm.environment.get("${clientId}") || "${clientId}";
const clientSecret = pm.environment.get("${clientSecret}") || "${clientSecret}";

pm.sendRequest({
    url: tokenUrl,
    method: "POST",
    header: { "Content-Type": "application/x-www-form-urlencoded" },
    body: {
        mode: "urlencoded",
        urlencoded: [
            { key: "grant_type", value: "${grantType}" },
            { key: "client_id", value: clientId },
            { key: "client_secret", value: clientSecret }${scope ? `,\n            { key: "scope", value: "${scope}" }` : ""}
        ]
    }
}, function (err, res) {
    if (err) { console.error(err); return; }
    const token = res.json().access_token;
    pm.environment.set("bearer_token", token);
});`;
}

export function bearerAuthHeader() {
  return { key: "Authorization", value: "Bearer {{bearer_token}}" };
}
