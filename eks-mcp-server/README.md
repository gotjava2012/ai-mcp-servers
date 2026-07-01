# EKS MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/eks-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

AWS EKS cluster management, Kubernetes resources, ECR, networking, Argo CD, CloudWatch logs (52 tools).

## Env Vars

Uses your AWS CLI credentials (`~/.aws/credentials`). No additional env vars required.

## Tools (52)

Covers: EKS clusters, node groups, add-ons, Fargate profiles, Kubernetes resources (pods, deployments, services, configmaps, HPAs, ingresses, namespaces, nodes, events), ECR repositories, VPCs/subnets/security groups, IAM roles, Argo CD applications, and CloudWatch log search.

See `index.js` for the full tool list.
