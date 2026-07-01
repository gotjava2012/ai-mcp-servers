# Spring Boot MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/spring-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

Scaffold, generate, build, and manage Spring Boot projects entirely through AI (18 tools).

## Env Vars

No environment variables required.

## Tools (18)

### Project Init
| Tool | Description |
|------|-------------|
| `spring_init` | Generate a new Spring Boot project using start.spring.io |

### Dependency Management
| Tool | Description |
|------|-------------|
| `spring_add_dep` | Add a Maven/Gradle dependency |
| `spring_list_deps` | List dependencies from pom.xml or build.gradle |
| `spring_check_updates` | Check for outdated dependencies |
| `spring_update_deps` | Auto-update dependencies to latest versions |
| `spring_update_parent` | Update Spring Boot parent version |

### Code Generators
| Tool | Description |
|------|-------------|
| `spring_gen_entity` | Generate a JPA entity class |
| `spring_gen_repository` | Generate a Spring Data JPA repository interface |
| `spring_gen_service` | Generate a service class with CRUD operations |
| `spring_gen_controller` | Generate a REST controller |
| `spring_gen_dto` | Generate a DTO / record class |
| `spring_gen_exception_handler` | Generate a global exception handler with @ControllerAdvice |

### Configuration
| Tool | Description |
|------|-------------|
| `spring_gen_config` | Generate application.properties or application.yml entries |
| `spring_gen_security_config` | Generate a Spring Security configuration class |

### Build & Run
| Tool | Description |
|------|-------------|
| `spring_build` | Build the project (mvn/gradle) |
| `spring_run` | Start the Spring Boot application in background |
| `spring_test` | Run tests |

### Analysis
| Tool | Description |
|------|-------------|
| `spring_analyze` | Analyze a Spring Boot project structure |
