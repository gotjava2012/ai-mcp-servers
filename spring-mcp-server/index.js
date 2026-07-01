// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";
import { execSync } from "child_process";

const server = new McpServer({ name: "spring-mcp-server", version: "1.0.0" });

function text(str) {
  return { content: [{ type: "text", text: typeof str === "string" ? str : JSON.stringify(str, null, 2) }] };
}

async function fileExists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function findPomOrGradle(projectDir) {
  if (await fileExists(path.join(projectDir, "pom.xml"))) return "maven";
  if (await fileExists(path.join(projectDir, "build.gradle"))) return "gradle";
  if (await fileExists(path.join(projectDir, "build.gradle.kts"))) return "gradle-kts";
  throw new Error("No pom.xml or build.gradle found in " + projectDir);
}

function javaDir(projectDir, basePackage, scope = "main") {
  return path.join(projectDir, "src", scope, "java", ...basePackage.split("."));
}

// ============================================================
// PROJECT INIT
// ============================================================

server.tool("spring_init", "Generate a new Spring Boot project using start.spring.io", {
  projectDir: z.string().describe("Absolute path where project will be created"),
  groupId: z.string().optional().default("com.example"),
  artifactId: z.string().optional().default("demo"),
  name: z.string().optional().default("demo"),
  description: z.string().optional().default("Spring Boot application"),
  packageName: z.string().optional(),
  javaVersion: z.enum(["17", "21", "23"]).optional().default("21"),
  springBootVersion: z.string().optional().default("3.4.4"),
  buildTool: z.enum(["maven", "gradle-kotlin"]).optional().default("maven"),
  dependencies: z.array(z.string()).optional().default(["web", "devtools"]).describe("Spring Initializr dependency IDs: web, data-jpa, security, actuator, lombok, etc."),
}, async ({ projectDir, groupId, artifactId, name, description, packageName, javaVersion, springBootVersion, buildTool, dependencies }) => {
  const pkg = packageName || `${groupId}.${artifactId.replace(/-/g, "")}`;
  const type = buildTool === "maven" ? "maven-project" : "gradle-project";
  const params = new URLSearchParams({
    type, groupId, artifactId, name, description, packageName: pkg,
    javaVersion, bootVersion: springBootVersion, language: "java",
  });
  dependencies.forEach(d => params.append("dependencies", d));

  const url = `https://start.spring.io/starter.zip?${params}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`start.spring.io returned ${resp.status}: ${await resp.text()}`);

  await fs.mkdir(projectDir, { recursive: true });
  const zipPath = path.join(projectDir, "__init.zip");
  await fs.writeFile(zipPath, Buffer.from(await resp.arrayBuffer()));
  execSync(`unzip -o "${zipPath}" -d "${projectDir}"`, { stdio: "pipe" });
  await fs.unlink(zipPath);

  return text(`Created Spring Boot ${springBootVersion} project at ${projectDir}\nPackage: ${pkg}\nBuild: ${buildTool}\nDeps: ${dependencies.join(", ")}`);
});

// ============================================================
// DEPENDENCY MANAGEMENT
// ============================================================

server.tool("spring_add_dep", "Add a Maven/Gradle dependency to the project", {
  projectDir: z.string(),
  groupId: z.string(),
  artifactId: z.string(),
  version: z.string().optional(),
  scope: z.string().optional().describe("e.g. test, provided, runtime"),
}, async ({ projectDir, groupId, artifactId, version, scope }) => {
  const buildTool = await findPomOrGradle(projectDir);
  if (buildTool === "maven") {
    const pomPath = path.join(projectDir, "pom.xml");
    let pom = await fs.readFile(pomPath, "utf8");
    let dep = `\t\t<dependency>\n\t\t\t<groupId>${groupId}</groupId>\n\t\t\t<artifactId>${artifactId}</artifactId>\n`;
    if (version) dep += `\t\t\t<version>${version}</version>\n`;
    if (scope) dep += `\t\t\t<scope>${scope}</scope>\n`;
    dep += `\t\t</dependency>`;
    if (pom.includes(`<artifactId>${artifactId}</artifactId>`)) return text(`${artifactId} already in pom.xml`);
    pom = pom.replace("</dependencies>", dep + "\n\t</dependencies>");
    await fs.writeFile(pomPath, pom);
    return text(`Added ${groupId}:${artifactId}${version ? ":" + version : ""} to pom.xml`);
  } else {
    const ext = buildTool === "gradle-kts" ? "build.gradle.kts" : "build.gradle";
    const gradlePath = path.join(projectDir, ext);
    let gradle = await fs.readFile(gradlePath, "utf8");
    const config = scope === "test" ? "testImplementation" : scope === "runtime" ? "runtimeOnly" : "implementation";
    const coord = version ? `${groupId}:${artifactId}:${version}` : `${groupId}:${artifactId}`;
    const line = buildTool === "gradle-kts" ? `\t${config}("${coord}")` : `\t${config} '${coord}'`;
    if (gradle.includes(artifactId)) return text(`${artifactId} already in ${ext}`);
    gradle = gradle.replace(/dependencies\s*\{/, `dependencies {\n${line}`);
    await fs.writeFile(gradlePath, gradle);
    return text(`Added ${coord} to ${ext}`);
  }
});

server.tool("spring_list_deps", "List dependencies from pom.xml or build.gradle", {
  projectDir: z.string(),
}, async ({ projectDir }) => {
  const buildTool = await findPomOrGradle(projectDir);
  if (buildTool === "maven") {
    const pom = await fs.readFile(path.join(projectDir, "pom.xml"), "utf8");
    const deps = [...pom.matchAll(/<dependency>\s*<groupId>(.*?)<\/groupId>\s*<artifactId>(.*?)<\/artifactId>(?:\s*<version>(.*?)<\/version>)?(?:\s*<scope>(.*?)<\/scope>)?/gs)];
    return text(deps.map(m => ({ groupId: m[1], artifactId: m[2], version: m[3] || "managed", scope: m[4] || "compile" })));
  } else {
    const ext = buildTool === "gradle-kts" ? "build.gradle.kts" : "build.gradle";
    const gradle = await fs.readFile(path.join(projectDir, ext), "utf8");
    const deps = [...gradle.matchAll(/(implementation|testImplementation|runtimeOnly|compileOnly|api)\s*[\('"]+([^'")]+)/g)];
    return text(deps.map(m => ({ config: m[1], coordinate: m[2] })));
  }
});

// ============================================================
// CODE GENERATORS
// ============================================================

server.tool("spring_gen_entity", "Generate a JPA entity class", {
  projectDir: z.string(),
  basePackage: z.string().describe("e.g. com.example.demo"),
  entityName: z.string().describe("PascalCase, e.g. Product"),
  tableName: z.string().optional(),
  fields: z.array(z.object({
    name: z.string(),
    type: z.string().describe("Java type: String, Long, Integer, Boolean, LocalDateTime, BigDecimal, etc."),
    nullable: z.boolean().optional().default(true),
    unique: z.boolean().optional().default(false),
    columnName: z.string().optional(),
  })),
}, async ({ projectDir, basePackage, entityName, tableName, fields }) => {
  const dir = path.join(javaDir(projectDir, basePackage), "entity");
  await fs.mkdir(dir, { recursive: true });

  const table = tableName || entityName.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase() + "s";
  const imports = new Set(["jakarta.persistence.*"]);
  fields.forEach(f => {
    if (f.type === "LocalDateTime") imports.add("java.time.LocalDateTime");
    if (f.type === "LocalDate") imports.add("java.time.LocalDate");
    if (f.type === "BigDecimal") imports.add("java.math.BigDecimal");
  });

  const fieldLines = fields.map(f => {
    const annots = [];
    const colAttrs = [];
    if (!f.nullable) colAttrs.push("nullable = false");
    if (f.unique) colAttrs.push("unique = true");
    if (f.columnName) colAttrs.push(`name = "${f.columnName}"`);
    if (colAttrs.length) annots.push(`    @Column(${colAttrs.join(", ")})`);
    return `${annots.length ? annots.join("\n") + "\n" : ""}    private ${f.type} ${f.name};`;
  }).join("\n\n");

  const gettersSetters = fields.map(f => {
    const cap = f.name[0].toUpperCase() + f.name.slice(1);
    return `    public ${f.type} get${cap}() { return ${f.name}; }\n    public void set${cap}(${f.type} ${f.name}) { this.${f.name} = ${f.name}; }`;
  }).join("\n\n");

  const code = `package ${basePackage}.entity;

${[...imports].map(i => `import ${i};`).join("\n")}

@Entity
@Table(name = "${table}")
public class ${entityName} {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

${fieldLines}

    public ${entityName}() {}

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

${gettersSetters}
}
`;
  await fs.writeFile(path.join(dir, `${entityName}.java`), code);
  return text(`Created entity: ${basePackage}.entity.${entityName} -> ${dir}/${entityName}.java`);
});

server.tool("spring_gen_repository", "Generate a Spring Data JPA repository interface", {
  projectDir: z.string(),
  basePackage: z.string(),
  entityName: z.string(),
  idType: z.string().optional().default("Long"),
  customQueries: z.array(z.object({
    methodName: z.string(),
    jpql: z.string().optional(),
  })).optional().default([]),
}, async ({ projectDir, basePackage, entityName, idType, customQueries }) => {
  const dir = path.join(javaDir(projectDir, basePackage), "repository");
  await fs.mkdir(dir, { recursive: true });

  const queries = customQueries.map(q => {
    if (q.jpql) return `    @Query("${q.jpql}")\n    ${q.methodName};`;
    return `    ${q.methodName};`;
  }).join("\n\n");

  const code = `package ${basePackage}.repository;

import ${basePackage}.entity.${entityName};
import org.springframework.data.jpa.repository.JpaRepository;
${customQueries.some(q => q.jpql) ? "import org.springframework.data.jpa.repository.Query;\n" : ""}import org.springframework.stereotype.Repository;

@Repository
public interface ${entityName}Repository extends JpaRepository<${entityName}, ${idType}> {
${queries}
}
`;
  await fs.writeFile(path.join(dir, `${entityName}Repository.java`), code);
  return text(`Created repository: ${basePackage}.repository.${entityName}Repository`);
});

server.tool("spring_gen_service", "Generate a service class with CRUD operations", {
  projectDir: z.string(),
  basePackage: z.string(),
  entityName: z.string(),
  methods: z.array(z.enum(["findAll", "findById", "create", "update", "delete"])).optional().default(["findAll", "findById", "create", "update", "delete"]),
}, async ({ projectDir, basePackage, entityName, methods }) => {
  const dir = path.join(javaDir(projectDir, basePackage), "service");
  await fs.mkdir(dir, { recursive: true });

  const lcName = entityName[0].toLowerCase() + entityName.slice(1);
  const repoField = `${lcName}Repository`;

  const methodCode = {
    findAll: `    public List<${entityName}> findAll() {\n        return ${repoField}.findAll();\n    }`,
    findById: `    public Optional<${entityName}> findById(Long id) {\n        return ${repoField}.findById(id);\n    }`,
    create: `    public ${entityName} create(${entityName} ${lcName}) {\n        return ${repoField}.save(${lcName});\n    }`,
    update: `    public ${entityName} update(Long id, ${entityName} ${lcName}) {\n        ${lcName}.setId(id);\n        return ${repoField}.save(${lcName});\n    }`,
    delete: `    public void delete(Long id) {\n        ${repoField}.deleteById(id);\n    }`,
  };

  const code = `package ${basePackage}.service;

import ${basePackage}.entity.${entityName};
import ${basePackage}.repository.${entityName}Repository;
import org.springframework.stereotype.Service;
import java.util.List;
import java.util.Optional;

@Service
public class ${entityName}Service {

    private final ${entityName}Repository ${repoField};

    public ${entityName}Service(${entityName}Repository ${repoField}) {
        this.${repoField} = ${repoField};
    }

${methods.map(m => methodCode[m]).join("\n\n")}
}
`;
  await fs.writeFile(path.join(dir, `${entityName}Service.java`), code);
  return text(`Created service: ${basePackage}.service.${entityName}Service`);
});

server.tool("spring_gen_controller", "Generate a REST controller", {
  projectDir: z.string(),
  basePackage: z.string(),
  entityName: z.string(),
  basePath: z.string().optional().describe("e.g. /api/products"),
  endpoints: z.array(z.enum(["getAll", "getById", "create", "update", "delete"])).optional().default(["getAll", "getById", "create", "update", "delete"]),
}, async ({ projectDir, basePackage, entityName, basePath, endpoints }) => {
  const dir = path.join(javaDir(projectDir, basePackage), "controller");
  await fs.mkdir(dir, { recursive: true });

  const lcName = entityName[0].toLowerCase() + entityName.slice(1);
  const bp = basePath || `/api/${lcName}s`;
  const svcField = `${lcName}Service`;

  const epCode = {
    getAll: `    @GetMapping\n    public List<${entityName}> getAll() {\n        return ${svcField}.findAll();\n    }`,
    getById: `    @GetMapping("/{id}")\n    public ResponseEntity<${entityName}> getById(@PathVariable Long id) {\n        return ${svcField}.findById(id)\n                .map(ResponseEntity::ok)\n                .orElse(ResponseEntity.notFound().build());\n    }`,
    create: `    @PostMapping\n    public ${entityName} create(@RequestBody ${entityName} ${lcName}) {\n        return ${svcField}.create(${lcName});\n    }`,
    update: `    @PutMapping("/{id}")\n    public ${entityName} update(@PathVariable Long id, @RequestBody ${entityName} ${lcName}) {\n        return ${svcField}.update(id, ${lcName});\n    }`,
    delete: `    @DeleteMapping("/{id}")\n    public ResponseEntity<Void> delete(@PathVariable Long id) {\n        ${svcField}.delete(id);\n        return ResponseEntity.noContent().build();\n    }`,
  };

  const code = `package ${basePackage}.controller;

import ${basePackage}.entity.${entityName};
import ${basePackage}.service.${entityName}Service;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@RestController
@RequestMapping("${bp}")
public class ${entityName}Controller {

    private final ${entityName}Service ${svcField};

    public ${entityName}Controller(${entityName}Service ${svcField}) {
        this.${svcField} = ${svcField};
    }

${endpoints.map(e => epCode[e]).join("\n\n")}
}
`;
  await fs.writeFile(path.join(dir, `${entityName}Controller.java`), code);
  return text(`Created controller: ${basePackage}.controller.${entityName}Controller -> ${bp}`);
});

server.tool("spring_gen_dto", "Generate a DTO / record class", {
  projectDir: z.string(),
  basePackage: z.string(),
  dtoName: z.string(),
  useRecord: z.boolean().optional().default(true),
  fields: z.array(z.object({ name: z.string(), type: z.string() })),
}, async ({ projectDir, basePackage, dtoName, useRecord, fields }) => {
  const dir = path.join(javaDir(projectDir, basePackage), "dto");
  await fs.mkdir(dir, { recursive: true });

  let code;
  if (useRecord) {
    const params = fields.map(f => `${f.type} ${f.name}`).join(", ");
    code = `package ${basePackage}.dto;\n\npublic record ${dtoName}(${params}) {}\n`;
  } else {
    const fieldLines = fields.map(f => `    private ${f.type} ${f.name};`).join("\n");
    const gs = fields.map(f => {
      const cap = f.name[0].toUpperCase() + f.name.slice(1);
      return `    public ${f.type} get${cap}() { return ${f.name}; }\n    public void set${cap}(${f.type} ${f.name}) { this.${f.name} = ${f.name}; }`;
    }).join("\n\n");
    code = `package ${basePackage}.dto;\n\npublic class ${dtoName} {\n\n${fieldLines}\n\n${gs}\n}\n`;
  }
  await fs.writeFile(path.join(dir, `${dtoName}.java`), code);
  return text(`Created DTO: ${basePackage}.dto.${dtoName}`);
});

server.tool("spring_gen_exception_handler", "Generate a global exception handler with @ControllerAdvice", {
  projectDir: z.string(),
  basePackage: z.string(),
}, async ({ projectDir, basePackage }) => {
  const dir = path.join(javaDir(projectDir, basePackage), "exception");
  await fs.mkdir(dir, { recursive: true });

  const notFound = `package ${basePackage}.exception;\n\npublic class ResourceNotFoundException extends RuntimeException {\n    public ResourceNotFoundException(String message) { super(message); }\n}\n`;

  const handler = `package ${basePackage}.exception;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.bind.annotation.ExceptionHandler;
import java.time.LocalDateTime;
import java.util.Map;

@ControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<Map<String, Object>> handleNotFound(ResourceNotFoundException ex) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                "timestamp", LocalDateTime.now().toString(),
                "status", 404,
                "error", "Not Found",
                "message", ex.getMessage()));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> handleGeneral(Exception ex) {
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of(
                "timestamp", LocalDateTime.now().toString(),
                "status", 500,
                "error", "Internal Server Error",
                "message", ex.getMessage()));
    }
}
`;
  await fs.writeFile(path.join(dir, "ResourceNotFoundException.java"), notFound);
  await fs.writeFile(path.join(dir, "GlobalExceptionHandler.java"), handler);
  return text(`Created exception handler: ${basePackage}.exception.GlobalExceptionHandler`);
});

// ============================================================
// CONFIG GENERATORS
// ============================================================

server.tool("spring_gen_config", "Generate application.properties or application.yml entries", {
  projectDir: z.string(),
  format: z.enum(["properties", "yml"]).optional().default("properties"),
  profile: z.string().optional().describe("e.g. dev, prod — creates application-{profile}.properties"),
  properties: z.record(z.string()).describe("Key-value pairs, e.g. { 'spring.datasource.url': 'jdbc:postgresql://...' }"),
}, async ({ projectDir, format, profile, properties }) => {
  const suffix = profile ? `-${profile}` : "";
  const filename = format === "yml" ? `application${suffix}.yml` : `application${suffix}.properties`;
  const filePath = path.join(projectDir, "src", "main", "resources", filename);

  let content;
  if (format === "properties") {
    content = Object.entries(properties).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
  } else {
    // Simple flat-to-yaml conversion
    const lines = [];
    for (const [k, v] of Object.entries(properties)) {
      const parts = k.split(".");
      let indent = "";
      parts.forEach((p, i) => {
        if (i < parts.length - 1) { lines.push(`${indent}${p}:`); indent += "  "; }
        else lines.push(`${indent}${p}: ${v}`);
      });
    }
    content = lines.join("\n") + "\n";
  }

  const existing = await fileExists(filePath) ? await fs.readFile(filePath, "utf8") : "";
  await fs.writeFile(filePath, existing + content);
  return text(`Updated ${filename} with ${Object.keys(properties).length} properties`);
});

server.tool("spring_gen_security_config", "Generate a Spring Security configuration class", {
  projectDir: z.string(),
  basePackage: z.string(),
  enableCors: z.boolean().optional().default(true),
  publicPaths: z.array(z.string()).optional().default(["/api/**"]),
  enableJwt: z.boolean().optional().default(false),
}, async ({ projectDir, basePackage, enableCors, publicPaths, enableJwt }) => {
  const dir = path.join(javaDir(projectDir, basePackage), "config");
  await fs.mkdir(dir, { recursive: true });

  const matchers = publicPaths.map(p => `                        .requestMatchers("${p}").permitAll()`).join("\n");

  const code = `package ${basePackage}.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;
${enableJwt ? "import org.springframework.security.config.http.SessionCreationPolicy;\n" : ""}
@Configuration
@EnableWebSecurity
public class SecurityConfig {

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
            .csrf(csrf -> csrf.disable())${enableCors ? "\n            .cors(cors -> {})" : ""}
            .authorizeHttpRequests(auth -> auth
${matchers}
                        .anyRequest().authenticated())${enableJwt ? "\n            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))\n            .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt -> {}))" : ""};
        return http.build();
    }
}
`;
  await fs.writeFile(path.join(dir, "SecurityConfig.java"), code);
  return text(`Created security config: ${basePackage}.config.SecurityConfig`);
});

// ============================================================
// BUILD & RUN
// ============================================================

server.tool("spring_build", "Build the project (mvn/gradle)", {
  projectDir: z.string(),
  skipTests: z.boolean().optional().default(false),
}, async ({ projectDir, skipTests }) => {
  const buildTool = await findPomOrGradle(projectDir);
  let cmd;
  if (buildTool === "maven") {
    cmd = `./mvnw clean package${skipTests ? " -DskipTests" : ""}`;
  } else {
    cmd = `./gradlew clean build${skipTests ? " -x test" : ""}`;
  }
  try {
    const output = execSync(cmd, { cwd: projectDir, stdio: "pipe", timeout: 300000 }).toString();
    return text(`Build successful.\n${output.slice(-500)}`);
  } catch (e) {
    return text(`Build failed:\n${e.stderr?.toString().slice(-1000) || e.message}`);
  }
});

server.tool("spring_run", "Start the Spring Boot application (returns immediately, runs in background)", {
  projectDir: z.string(),
  profile: z.string().optional(),
}, async ({ projectDir, profile }) => {
  const buildTool = await findPomOrGradle(projectDir);
  const profileArg = profile ? ` -Dspring.profiles.active=${profile}` : "";
  let cmd;
  if (buildTool === "maven") cmd = `./mvnw spring-boot:run${profileArg}`;
  else cmd = `./gradlew bootRun${profileArg ? ` --args='--spring.profiles.active=${profile}'` : ""}`;

  try {
    execSync(`cd "${projectDir}" && nohup ${cmd} > /tmp/spring-boot.log 2>&1 &`, { shell: true, stdio: "pipe" });
    return text(`Spring Boot starting in background. Logs: /tmp/spring-boot.log\nRun: tail -f /tmp/spring-boot.log`);
  } catch (e) {
    return text(`Failed to start: ${e.message}`);
  }
});

server.tool("spring_test", "Run tests", {
  projectDir: z.string(),
  testClass: z.string().optional().describe("Specific test class name to run"),
}, async ({ projectDir, testClass }) => {
  const buildTool = await findPomOrGradle(projectDir);
  let cmd;
  if (buildTool === "maven") {
    cmd = testClass ? `./mvnw test -Dtest=${testClass}` : `./mvnw test`;
  } else {
    cmd = testClass ? `./gradlew test --tests ${testClass}` : `./gradlew test`;
  }
  try {
    const output = execSync(cmd, { cwd: projectDir, stdio: "pipe", timeout: 300000 }).toString();
    return text(`Tests passed.\n${output.slice(-500)}`);
  } catch (e) {
    return text(`Tests failed:\n${e.stderr?.toString().slice(-1000) || e.message}`);
  }
});

// ============================================================
// ANALYSIS
// ============================================================

server.tool("spring_analyze", "Analyze a Spring Boot project structure", {
  projectDir: z.string(),
}, async ({ projectDir }) => {
  const buildTool = await findPomOrGradle(projectDir);
  const srcMain = path.join(projectDir, "src", "main", "java");

  async function walk(dir, base = "") {
    const files = [];
    try {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) files.push(...await walk(path.join(dir, entry.name), rel));
        else if (entry.name.endsWith(".java")) files.push(rel);
      }
    } catch {}
    return files;
  }

  const javaFiles = await walk(srcMain);
  const entities = javaFiles.filter(f => f.includes("/entity/") || f.includes("/model/"));
  const repos = javaFiles.filter(f => f.includes("/repository/"));
  const services = javaFiles.filter(f => f.includes("/service/"));
  const controllers = javaFiles.filter(f => f.includes("/controller/"));
  const configs = javaFiles.filter(f => f.includes("/config/"));

  return text({
    buildTool,
    totalJavaFiles: javaFiles.length,
    entities: entities.map(f => path.basename(f, ".java")),
    repositories: repos.map(f => path.basename(f, ".java")),
    services: services.map(f => path.basename(f, ".java")),
    controllers: controllers.map(f => path.basename(f, ".java")),
    configs: configs.map(f => path.basename(f, ".java")),
    allFiles: javaFiles,
  });
});

// ============================================================
// DEPENDENCY UPDATES
// ============================================================

server.tool("spring_check_updates", "Check for outdated dependencies in pom.xml or build.gradle", {
  projectDir: z.string(),
}, async ({ projectDir }) => {
  const buildTool = await findPomOrGradle(projectDir);
  let cmd;
  if (buildTool === "maven") {
    cmd = `./mvnw versions:display-dependency-updates -q`;
  } else {
    cmd = `./gradlew dependencyUpdates -q`;
  }
  try {
    const output = execSync(cmd, { cwd: projectDir, stdio: "pipe", timeout: 120000 }).toString();
    return text(output);
  } catch (e) {
    return text(`Failed: ${e.stderr?.toString().slice(-1000) || e.message}`);
  }
});

server.tool("spring_update_deps", "Auto-update dependencies in pom.xml to latest versions", {
  projectDir: z.string(),
  includes: z.string().optional().describe("Comma-separated groupId:artifactId patterns to include, e.g. 'org.springframework.boot:*'"),
  excludes: z.string().optional().describe("Comma-separated groupId:artifactId patterns to exclude"),
  allowMajor: z.boolean().optional().default(false).describe("Allow major version bumps"),
}, async ({ projectDir, includes, excludes, allowMajor }) => {
  const buildTool = await findPomOrGradle(projectDir);

  if (buildTool === "maven") {
    const pomPath = path.join(projectDir, "pom.xml");
    const before = await fs.readFile(pomPath, "utf8");

    let cmd = `./mvnw versions:use-latest-releases -q`;
    if (!allowMajor) cmd += ` -DallowMajorUpdates=false`;
    if (includes) cmd += ` -Dincludes=${includes}`;
    if (excludes) cmd += ` -Dexcludes=${excludes}`;

    try {
      execSync(cmd, { cwd: projectDir, stdio: "pipe", timeout: 120000 });
    } catch (e) {
      return text(`Update failed: ${e.stderr?.toString().slice(-1000) || e.message}`);
    }

    const after = await fs.readFile(pomPath, "utf8");
    if (before === after) return text("All dependencies are already up to date.");

    // Diff the versions that changed
    const beforeDeps = [...before.matchAll(/<dependency>\s*<groupId>(.*?)<\/groupId>\s*<artifactId>(.*?)<\/artifactId>\s*<version>(.*?)<\/version>/gs)];
    const afterDeps = [...after.matchAll(/<dependency>\s*<groupId>(.*?)<\/groupId>\s*<artifactId>(.*?)<\/artifactId>\s*<version>(.*?)<\/version>/gs)];

    const changes = [];
    for (const ad of afterDeps) {
      const bd = beforeDeps.find(b => b[1] === ad[1] && b[2] === ad[2]);
      if (bd && bd[3] !== ad[3]) {
        changes.push({ groupId: ad[1], artifactId: ad[2], from: bd[3], to: ad[3] });
      }
    }

    return text({ updated: changes.length, changes });
  } else {
    return text("Auto-update is only supported for Maven projects. For Gradle, use the 'com.github.ben-manes.versions' plugin and run: ./gradlew useLatestVersions");
  }
});

server.tool("spring_update_parent", "Update Spring Boot parent version in pom.xml", {
  projectDir: z.string(),
  version: z.string().optional().describe("Target version, e.g. '3.4.4'. Omit to get latest."),
}, async ({ projectDir, version }) => {
  const pomPath = path.join(projectDir, "pom.xml");
  let pom = await fs.readFile(pomPath, "utf8");

  if (!version) {
    try {
      const cmd = `./mvnw versions:display-parent-updates -q`;
      const output = execSync(cmd, { cwd: projectDir, stdio: "pipe", timeout: 60000 }).toString();
      const match = output.match(/(\d+\.\d+\.\d+)/g);
      if (match) version = match[match.length - 1];
      else return text("Already on latest parent version.\n" + output);
    } catch (e) {
      return text(`Failed to check: ${e.stderr?.toString().slice(-500) || e.message}`);
    }
  }

  const parentMatch = pom.match(/(<parent>[\s\S]*?<artifactId>spring-boot-starter-parent<\/artifactId>\s*<version>)(.*?)(<\/version>)/);
  if (!parentMatch) return text("No spring-boot-starter-parent found in pom.xml");

  const oldVersion = parentMatch[2];
  if (oldVersion === version) return text(`Already on Spring Boot ${version}`);

  pom = pom.replace(parentMatch[0], `${parentMatch[1]}${version}${parentMatch[3]}`);
  await fs.writeFile(pomPath, pom);
  return text(`Updated Spring Boot parent: ${oldVersion} → ${version}`);
});

// ============================================================
// STDIO TRANSPORT
// ============================================================

await server.connect(new StdioServerTransport());