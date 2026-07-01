// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { EKSClient, ListClustersCommand, DescribeClusterCommand, CreateClusterCommand, DeleteClusterCommand, ListNodegroupsCommand, DescribeNodegroupCommand, CreateNodegroupCommand, DeleteNodegroupCommand, UpdateNodegroupConfigCommand, ListAddonsCommand, DescribeAddonCommand, CreateAddonCommand, DeleteAddonCommand, ListFargateProfilesCommand, DescribeFargateProfileCommand, UpdateClusterVersionCommand, DescribeUpdateCommand, ListUpdatesCommand, AssociateAccessPolicyCommand, ListAccessEntriesCommand } from "@aws-sdk/client-eks";
import { ECRClient, DescribeRepositoriesCommand, ListImagesCommand, CreateRepositoryCommand } from "@aws-sdk/client-ecr";
import { EC2Client, DescribeSubnetsCommand, DescribeSecurityGroupsCommand, DescribeVpcsCommand } from "@aws-sdk/client-ec2";
import { IAMClient, ListRolesCommand, GetRoleCommand } from "@aws-sdk/client-iam";
import { CloudWatchLogsClient, GetLogEventsCommand, DescribeLogGroupsCommand, FilterLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import * as k8s from "@kubernetes/client-node";

const region = process.env.AWS_REGION || "us-east-1";
const eks = new EKSClient({ region });
const ecr = new ECRClient({ region });
const ec2 = new EC2Client({ region });
const iam = new IAMClient({ region });
const cwl = new CloudWatchLogsClient({ region });

const server = new McpServer({ name: "eks", version: "1.0.0" });

function json(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function txt(msg) {
  return { content: [{ type: "text", text: msg }] };
}

async function getK8sClient(clusterName) {
  const { cluster } = await eks.send(new DescribeClusterCommand({ name: clusterName }));
  const kc = new k8s.KubeConfig();
  kc.loadFromOptions({
    clusters: [{ name: clusterName, server: cluster.endpoint, caData: cluster.certificateAuthority.data }],
    contexts: [{ name: clusterName, cluster: clusterName, user: "aws" }],
    currentContext: clusterName,
    users: [{ name: "aws", exec: { apiVersion: "client.authentication.k8s.io/v1beta1", command: "aws", args: ["eks", "get-token", "--cluster-name", clusterName, "--region", region] } }],
  });
  return kc;
}

// ── Cluster Management ──

server.tool("eks_list_clusters", "List all EKS clusters in the region", {}, async () => {
  const { clusters } = await eks.send(new ListClustersCommand({}));
  return json({ clusters, region });
});

server.tool("eks_describe_cluster", "Get detailed info about an EKS cluster", { clusterName: z.string() }, async ({ clusterName }) => {
  const { cluster } = await eks.send(new DescribeClusterCommand({ name: clusterName }));
  return json(cluster);
});

server.tool("eks_create_cluster", "Create a new EKS cluster", {
  clusterName: z.string(),
  roleArn: z.string().describe("IAM role ARN for the cluster"),
  subnetIds: z.array(z.string()).describe("Subnet IDs for the cluster VPC"),
  securityGroupIds: z.array(z.string()).optional().describe("Security group IDs"),
  kubernetesVersion: z.string().optional().describe("e.g. 1.29, 1.30"),
  endpointPublicAccess: z.boolean().optional().default(true),
  endpointPrivateAccess: z.boolean().optional().default(false),
}, async ({ clusterName, roleArn, subnetIds, securityGroupIds, kubernetesVersion, endpointPublicAccess, endpointPrivateAccess }) => {
  const params = {
    name: clusterName,
    roleArn,
    resourcesVpcConfig: { subnetIds, securityGroupIds, endpointPublicAccess, endpointPrivateAccess },
  };
  if (kubernetesVersion) params.version = kubernetesVersion;
  const { cluster } = await eks.send(new CreateClusterCommand(params));
  return json({ message: "Cluster creation initiated", cluster: { name: cluster.name, status: cluster.status, arn: cluster.arn } });
});

server.tool("eks_delete_cluster", "Delete an EKS cluster", { clusterName: z.string() }, async ({ clusterName }) => {
  const { cluster } = await eks.send(new DeleteClusterCommand({ name: clusterName }));
  return json({ message: "Cluster deletion initiated", name: cluster.name, status: cluster.status });
});

server.tool("eks_upgrade_cluster", "Upgrade EKS cluster Kubernetes version", {
  clusterName: z.string(),
  targetVersion: z.string().describe("Target Kubernetes version e.g. 1.30"),
}, async ({ clusterName, targetVersion }) => {
  const { update } = await eks.send(new UpdateClusterVersionCommand({ name: clusterName, version: targetVersion }));
  return json({ message: "Cluster upgrade initiated", update });
});

// ── Node Groups ──

server.tool("eks_list_nodegroups", "List node groups for a cluster", { clusterName: z.string() }, async ({ clusterName }) => {
  const { nodegroups } = await eks.send(new ListNodegroupsCommand({ clusterName }));
  return json({ clusterName, nodegroups });
});

server.tool("eks_describe_nodegroup", "Get details of a node group", {
  clusterName: z.string(),
  nodegroupName: z.string(),
}, async ({ clusterName, nodegroupName }) => {
  const { nodegroup } = await eks.send(new DescribeNodegroupCommand({ clusterName, nodegroupName }));
  return json(nodegroup);
});

server.tool("eks_create_nodegroup", "Create a managed node group", {
  clusterName: z.string(),
  nodegroupName: z.string(),
  nodeRole: z.string().describe("IAM role ARN for the nodes"),
  subnetIds: z.array(z.string()),
  instanceTypes: z.array(z.string()).optional().default(["t3.medium"]),
  desiredSize: z.number().optional().default(2),
  minSize: z.number().optional().default(1),
  maxSize: z.number().optional().default(4),
  amiType: z.string().optional().describe("e.g. AL2_x86_64, AL2023_x86_64_STANDARD, BOTTLEROCKET_x86_64"),
  capacityType: z.enum(["ON_DEMAND", "SPOT"]).optional().default("ON_DEMAND"),
  diskSize: z.number().optional().default(20),
  labels: z.record(z.string()).optional(),
}, async ({ clusterName, nodegroupName, nodeRole, subnetIds, instanceTypes, desiredSize, minSize, maxSize, amiType, capacityType, diskSize, labels }) => {
  const params = {
    clusterName, nodegroupName, nodeRole, subnets: subnetIds, instanceTypes, capacityType, diskSize,
    scalingConfig: { desiredSize, minSize, maxSize },
  };
  if (amiType) params.amiType = amiType;
  if (labels) params.labels = labels;
  const { nodegroup } = await eks.send(new CreateNodegroupCommand(params));
  return json({ message: "Node group creation initiated", name: nodegroup.nodegroupName, status: nodegroup.status });
});

server.tool("eks_delete_nodegroup", "Delete a managed node group", {
  clusterName: z.string(),
  nodegroupName: z.string(),
}, async ({ clusterName, nodegroupName }) => {
  const { nodegroup } = await eks.send(new DeleteNodegroupCommand({ clusterName, nodegroupName }));
  return json({ message: "Node group deletion initiated", name: nodegroup.nodegroupName, status: nodegroup.status });
});

server.tool("eks_scale_nodegroup", "Scale a node group", {
  clusterName: z.string(),
  nodegroupName: z.string(),
  desiredSize: z.number(),
  minSize: z.number().optional(),
  maxSize: z.number().optional(),
}, async ({ clusterName, nodegroupName, desiredSize, minSize, maxSize }) => {
  const scalingConfig = { desiredSize };
  if (minSize !== undefined) scalingConfig.minSize = minSize;
  if (maxSize !== undefined) scalingConfig.maxSize = maxSize;
  const { update } = await eks.send(new UpdateNodegroupConfigCommand({ clusterName, nodegroupName, scalingConfig }));
  return json({ message: "Scaling update initiated", update });
});

// ── Fargate Profiles ──

server.tool("eks_list_fargate_profiles", "List Fargate profiles for a cluster", { clusterName: z.string() }, async ({ clusterName }) => {
  const { fargateProfileNames } = await eks.send(new ListFargateProfilesCommand({ clusterName }));
  return json({ clusterName, fargateProfileNames });
});

server.tool("eks_describe_fargate_profile", "Describe a Fargate profile", {
  clusterName: z.string(),
  fargateProfileName: z.string(),
}, async ({ clusterName, fargateProfileName }) => {
  const { fargateProfile } = await eks.send(new DescribeFargateProfileCommand({ clusterName, fargateProfileName }));
  return json(fargateProfile);
});

// ── Add-ons ──

server.tool("eks_list_addons", "List installed add-ons for a cluster", { clusterName: z.string() }, async ({ clusterName }) => {
  const { addons } = await eks.send(new ListAddonsCommand({ clusterName }));
  return json({ clusterName, addons });
});

server.tool("eks_describe_addon", "Describe an add-on", {
  clusterName: z.string(),
  addonName: z.string(),
}, async ({ clusterName, addonName }) => {
  const { addon } = await eks.send(new DescribeAddonCommand({ clusterName, addonName }));
  return json(addon);
});

server.tool("eks_install_addon", "Install an add-on on a cluster", {
  clusterName: z.string(),
  addonName: z.string().describe("e.g. vpc-cni, coredns, kube-proxy, aws-ebs-csi-driver"),
  addonVersion: z.string().optional(),
  serviceAccountRoleArn: z.string().optional(),
}, async ({ clusterName, addonName, addonVersion, serviceAccountRoleArn }) => {
  const params = { clusterName, addonName };
  if (addonVersion) params.addonVersion = addonVersion;
  if (serviceAccountRoleArn) params.serviceAccountRoleArn = serviceAccountRoleArn;
  const { addon } = await eks.send(new CreateAddonCommand(params));
  return json({ message: "Add-on installation initiated", addon: { name: addon.addonName, status: addon.status } });
});

server.tool("eks_delete_addon", "Remove an add-on from a cluster", {
  clusterName: z.string(),
  addonName: z.string(),
}, async ({ clusterName, addonName }) => {
  const { addon } = await eks.send(new DeleteAddonCommand({ clusterName, addonName }));
  return json({ message: "Add-on deletion initiated", name: addon.addonName, status: addon.status });
});

// ── Updates / Rollouts ──

server.tool("eks_list_updates", "List updates for a cluster or nodegroup", {
  clusterName: z.string(),
  nodegroupName: z.string().optional(),
  addonName: z.string().optional(),
}, async ({ clusterName, nodegroupName, addonName }) => {
  const params = { name: clusterName };
  if (nodegroupName) params.nodegroupName = nodegroupName;
  if (addonName) params.addonName = addonName;
  const { updateIds } = await eks.send(new ListUpdatesCommand(params));
  return json({ clusterName, updateIds });
});

server.tool("eks_describe_update", "Get details of a cluster update", {
  clusterName: z.string(),
  updateId: z.string(),
}, async ({ clusterName, updateId }) => {
  const { update } = await eks.send(new DescribeUpdateCommand({ name: clusterName, updateId }));
  return json(update);
});

// ── ECR (Container Registry) ──

server.tool("ecr_list_repositories", "List ECR repositories", {}, async () => {
  const { repositories } = await ecr.send(new DescribeRepositoriesCommand({}));
  return json(repositories?.map(r => ({ name: r.repositoryName, uri: r.repositoryUri, createdAt: r.createdAt })));
});

server.tool("ecr_list_images", "List images in an ECR repository", {
  repositoryName: z.string(),
}, async ({ repositoryName }) => {
  const { imageIds } = await ecr.send(new ListImagesCommand({ repositoryName }));
  return json({ repositoryName, images: imageIds });
});

server.tool("ecr_create_repository", "Create an ECR repository", {
  repositoryName: z.string(),
  imageScanOnPush: z.boolean().optional().default(true),
}, async ({ repositoryName, imageScanOnPush }) => {
  const { repository } = await ecr.send(new CreateRepositoryCommand({
    repositoryName,
    imageScanningConfiguration: { scanOnPush: imageScanOnPush },
  }));
  return json({ message: "Repository created", name: repository.repositoryName, uri: repository.repositoryUri });
});

// ── VPC / Networking ──

server.tool("ec2_list_vpcs", "List VPCs (useful for cluster networking setup)", {}, async () => {
  const { Vpcs } = await ec2.send(new DescribeVpcsCommand({}));
  return json(Vpcs?.map(v => ({ vpcId: v.VpcId, cidr: v.CidrBlock, isDefault: v.IsDefault, tags: v.Tags })));
});

server.tool("ec2_list_subnets", "List subnets, optionally filtered by VPC", {
  vpcId: z.string().optional(),
}, async ({ vpcId }) => {
  const params = vpcId ? { Filters: [{ Name: "vpc-id", Values: [vpcId] }] } : {};
  const { Subnets } = await ec2.send(new DescribeSubnetsCommand(params));
  return json(Subnets?.map(s => ({ subnetId: s.SubnetId, vpcId: s.VpcId, az: s.AvailabilityZone, cidr: s.CidrBlock, mapPublicIp: s.MapPublicIpOnLaunch, tags: s.Tags })));
});

server.tool("ec2_list_security_groups", "List security groups, optionally filtered by VPC", {
  vpcId: z.string().optional(),
}, async ({ vpcId }) => {
  const params = vpcId ? { Filters: [{ Name: "vpc-id", Values: [vpcId] }] } : {};
  const { SecurityGroups } = await ec2.send(new DescribeSecurityGroupsCommand(params));
  return json(SecurityGroups?.map(sg => ({ groupId: sg.GroupId, groupName: sg.GroupName, vpcId: sg.VpcId, description: sg.Description })));
});

// ── IAM Roles ──

server.tool("iam_list_eks_roles", "List IAM roles that can be used with EKS", {}, async () => {
  const { Roles } = await iam.send(new ListRolesCommand({}));
  const eksRoles = Roles?.filter(r =>
    r.AssumeRolePolicyDocument && decodeURIComponent(r.AssumeRolePolicyDocument).includes("eks")
  );
  return json(eksRoles?.map(r => ({ roleName: r.RoleName, arn: r.Arn, path: r.Path })));
});

server.tool("iam_get_role", "Get details of an IAM role", { roleName: z.string() }, async ({ roleName }) => {
  const { Role } = await iam.send(new GetRoleCommand({ RoleName: roleName }));
  return json({ roleName: Role.RoleName, arn: Role.Arn, assumeRolePolicy: JSON.parse(decodeURIComponent(Role.AssumeRolePolicyDocument)) });
});

// ── Kubernetes Resources (via kubeconfig) ──

server.tool("k8s_get_namespaces", "List Kubernetes namespaces in a cluster", { clusterName: z.string() }, async ({ clusterName }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const { items } = await api.listNamespace();
  return json(items.map(n => ({ name: n.metadata.name, status: n.status.phase })));
});

server.tool("k8s_get_pods", "List pods in a namespace", {
  clusterName: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const { items } = await api.listNamespacedPod({ namespace });
  return json(items.map(p => ({
    name: p.metadata.name, namespace: p.metadata.namespace, status: p.status.phase,
    ready: p.status.containerStatuses?.every(c => c.ready) ?? false,
    restarts: p.status.containerStatuses?.reduce((sum, c) => sum + c.restartCount, 0) ?? 0,
    node: p.spec.nodeName,
  })));
});

server.tool("k8s_get_deployments", "List deployments in a namespace", {
  clusterName: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.AppsV1Api);
  const { items } = await api.listNamespacedDeployment({ namespace });
  return json(items.map(d => ({
    name: d.metadata.name, namespace: d.metadata.namespace,
    replicas: d.spec.replicas, readyReplicas: d.status.readyReplicas ?? 0,
    updatedReplicas: d.status.updatedReplicas ?? 0, image: d.spec.template.spec.containers[0]?.image,
  })));
});

server.tool("k8s_get_services", "List services in a namespace", {
  clusterName: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const { items } = await api.listNamespacedService({ namespace });
  return json(items.map(s => ({
    name: s.metadata.name, type: s.spec.type, clusterIP: s.spec.clusterIP,
    ports: s.spec.ports?.map(p => ({ port: p.port, targetPort: p.targetPort, protocol: p.protocol })),
    externalIP: s.status.loadBalancer?.ingress?.[0]?.hostname || s.status.loadBalancer?.ingress?.[0]?.ip,
  })));
});

server.tool("k8s_get_ingresses", "List ingresses in a namespace", {
  clusterName: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.NetworkingV1Api);
  const { items } = await api.listNamespacedIngress({ namespace });
  return json(items.map(i => ({
    name: i.metadata.name, namespace: i.metadata.namespace,
    hosts: i.spec.rules?.map(r => r.host),
    loadBalancer: i.status.loadBalancer?.ingress?.[0]?.hostname,
  })));
});

server.tool("k8s_scale_deployment", "Scale a deployment", {
  clusterName: z.string(),
  namespace: z.string(),
  deploymentName: z.string(),
  replicas: z.number(),
}, async ({ clusterName, namespace, deploymentName, replicas }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.AppsV1Api);
  await api.patchNamespacedDeployment({ name: deploymentName, namespace, body: { spec: { replicas } } });
  return txt(`Scaled ${deploymentName} to ${replicas} replicas`);
});

server.tool("k8s_restart_deployment", "Restart a deployment (rolling restart)", {
  clusterName: z.string(),
  namespace: z.string(),
  deploymentName: z.string(),
}, async ({ clusterName, namespace, deploymentName }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.AppsV1Api);
  await api.patchNamespacedDeployment({
    name: deploymentName, namespace,
    body: { spec: { template: { metadata: { annotations: { "kubectl.kubernetes.io/restartedAt": new Date().toISOString() } } } } },
  });
  return txt(`Rolling restart initiated for ${deploymentName}`);
});

server.tool("k8s_get_pod_logs", "Get logs from a pod", {
  clusterName: z.string(),
  namespace: z.string(),
  podName: z.string(),
  container: z.string().optional(),
  tailLines: z.number().optional().default(100),
}, async ({ clusterName, namespace, podName, container, tailLines }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const params = { name: podName, namespace, tailLines };
  if (container) params.container = container;
  const log = await api.readNamespacedPodLog(params);
  return txt(typeof log === "string" ? log : JSON.stringify(log));
});

server.tool("k8s_get_events", "Get events in a namespace (useful for debugging)", {
  clusterName: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const { items } = await api.listNamespacedEvent({ namespace });
  const recent = items.sort((a, b) => new Date(b.lastTimestamp) - new Date(a.lastTimestamp)).slice(0, 50);
  return json(recent.map(e => ({
    type: e.type, reason: e.reason, message: e.message,
    object: `${e.involvedObject.kind}/${e.involvedObject.name}`,
    count: e.count, lastSeen: e.lastTimestamp,
  })));
});

server.tool("k8s_get_nodes", "List cluster nodes with status and capacity", {
  clusterName: z.string(),
}, async ({ clusterName }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const { items } = await api.listNode();
  return json(items.map(n => ({
    name: n.metadata.name,
    status: n.status.conditions?.find(c => c.type === "Ready")?.status,
    instanceType: n.metadata.labels?.["node.kubernetes.io/instance-type"],
    zone: n.metadata.labels?.["topology.kubernetes.io/zone"],
    capacity: { cpu: n.status.capacity?.cpu, memory: n.status.capacity?.memory, pods: n.status.capacity?.pods },
    allocatable: { cpu: n.status.allocatable?.cpu, memory: n.status.allocatable?.memory },
  })));
});

server.tool("k8s_get_configmaps", "List ConfigMaps in a namespace", {
  clusterName: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const { items } = await api.listNamespacedConfigMap({ namespace });
  return json(items.map(c => ({ name: c.metadata.name, keys: Object.keys(c.data || {}) })));
});

server.tool("k8s_get_hpa", "List Horizontal Pod Autoscalers in a namespace", {
  clusterName: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const api = kc.makeApiClient(k8s.AutoscalingV2Api);
  const { items } = await api.listNamespacedHorizontalPodAutoscaler({ namespace });
  return json(items.map(h => ({
    name: h.metadata.name, target: h.spec.scaleTargetRef,
    minReplicas: h.spec.minReplicas, maxReplicas: h.spec.maxReplicas,
    currentReplicas: h.status.currentReplicas, desiredReplicas: h.status.desiredReplicas,
    metrics: h.spec.metrics,
  })));
});

server.tool("k8s_apply_yaml", "Apply a Kubernetes YAML manifest to a cluster", {
  clusterName: z.string(),
  yaml: z.string().describe("YAML manifest content"),
}, async ({ clusterName, yaml: yamlContent }) => {
  const kc = await getK8sClient(clusterName);
  const specs = k8s.loadAllYaml(yamlContent);
  const results = [];
  for (const spec of specs) {
    try {
      const created = await k8s.KubernetesObjectApi.makeApiClient(kc).create(spec);
      results.push({ kind: spec.kind, name: spec.metadata?.name, action: "created" });
    } catch (e) {
      if (e.statusCode === 409) {
        await k8s.KubernetesObjectApi.makeApiClient(kc).patch(spec);
        results.push({ kind: spec.kind, name: spec.metadata?.name, action: "updated" });
      } else {
        results.push({ kind: spec.kind, name: spec.metadata?.name, action: "error", error: e.message });
      }
    }
  }
  return json(results);
});

server.tool("k8s_delete_resource", "Delete a Kubernetes resource", {
  clusterName: z.string(),
  kind: z.string().describe("e.g. Deployment, Service, Pod, ConfigMap"),
  name: z.string(),
  namespace: z.string().optional().default("default"),
}, async ({ clusterName, kind, name, namespace }) => {
  const kc = await getK8sClient(clusterName);
  const objApi = k8s.KubernetesObjectApi.makeApiClient(kc);
  await objApi.delete({ apiVersion: kind === "Deployment" ? "apps/v1" : "v1", kind, metadata: { name, namespace } });
  return txt(`Deleted ${kind}/${name} in ${namespace}`);
});

// ── CloudWatch Logs ──

server.tool("logs_search", "Search CloudWatch logs for an EKS cluster", {
  clusterName: z.string(),
  logStreamPrefix: z.string().optional().describe("e.g. kube-apiserver-audit"),
  filterPattern: z.string().optional().describe("CloudWatch filter pattern"),
  startMinutesAgo: z.number().optional().default(60),
  limit: z.number().optional().default(50),
}, async ({ clusterName, logStreamPrefix, filterPattern, startMinutesAgo, limit }) => {
  const logGroupName = `/aws/eks/${clusterName}/cluster`;
  const params = {
    logGroupName,
    startTime: Date.now() - startMinutesAgo * 60 * 1000,
    limit,
    interleaved: true,
  };
  if (logStreamPrefix) params.logStreamNamePrefix = logStreamPrefix;
  if (filterPattern) params.filterPattern = filterPattern;
  try {
    const { events } = await cwl.send(new FilterLogEventsCommand(params));
    return json(events?.map(e => ({ timestamp: new Date(e.timestamp).toISOString(), message: e.message?.substring(0, 500), logStream: e.logStreamName })));
  } catch (e) {
    return txt(`Log group ${logGroupName} not found or not accessible. Enable control plane logging first.`);
  }
});

// ── Argo CD ──

const argoUrl = process.env.ARGOCD_SERVER_URL;
const argoToken = process.env.ARGOCD_AUTH_TOKEN;

async function argoFetch(path, method = "GET", body) {
  if (!argoUrl || !argoToken) throw new Error("ARGOCD_SERVER_URL and ARGOCD_AUTH_TOKEN must be set");
  const opts = { method, headers: { Authorization: `Bearer ${argoToken}`, "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${argoUrl}${path}`, opts);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Argo CD ${res.status}: ${text}`);
  }
  return res.status === 204 ? {} : res.json();
}

server.tool("argocd_list_applications", "List all Argo CD applications", {
  project: z.string().optional().describe("Filter by Argo CD project"),
}, async ({ project }) => {
  const params = project ? `?projects=${encodeURIComponent(project)}` : "";
  const data = await argoFetch(`/api/v1/applications${params}`);
  return json(data.items?.map(a => ({
    name: a.metadata.name, project: a.spec.project,
    repoURL: a.spec.source?.repoURL, path: a.spec.source?.path,
    targetRevision: a.spec.source?.targetRevision,
    namespace: a.spec.destination?.namespace, cluster: a.spec.destination?.server,
    syncStatus: a.status?.sync?.status, healthStatus: a.status?.health?.status,
  })));
});

server.tool("argocd_get_application", "Get detailed status of an Argo CD application", {
  appName: z.string(),
}, async ({ appName }) => {
  const a = await argoFetch(`/api/v1/applications/${encodeURIComponent(appName)}`);
  return json({
    name: a.metadata.name, project: a.spec.project,
    source: a.spec.source, destination: a.spec.destination,
    syncStatus: a.status?.sync?.status, healthStatus: a.status?.health?.status,
    syncRevision: a.status?.sync?.revision,
    conditions: a.status?.conditions,
    resources: a.status?.resources?.map(r => ({ kind: r.kind, name: r.name, namespace: r.namespace, status: r.status, health: r.health?.status })),
  });
});

server.tool("argocd_sync_application", "Trigger a sync (deploy) for an Argo CD application", {
  appName: z.string(),
  revision: z.string().optional().describe("Git revision to sync to (default: HEAD)"),
  prune: z.boolean().optional().default(false).describe("Remove resources not in Git"),
  dryRun: z.boolean().optional().default(false),
}, async ({ appName, revision, prune, dryRun }) => {
  const body = { prune, dryRun };
  if (revision) body.revision = revision;
  const data = await argoFetch(`/api/v1/applications/${encodeURIComponent(appName)}/sync`, "POST", body);
  return json({ message: `Sync initiated for ${appName}`, status: data.status?.sync?.status, revision: data.status?.sync?.revision });
});

server.tool("argocd_rollback", "Rollback an Argo CD application to a previous revision", {
  appName: z.string(),
  revisionId: z.number().describe("Deployment revision ID from history"),
}, async ({ appName, revisionId }) => {
  const data = await argoFetch(`/api/v1/applications/${encodeURIComponent(appName)}/rollback`, "POST", { id: revisionId });
  return json({ message: `Rollback initiated for ${appName} to revision ${revisionId}`, data });
});

server.tool("argocd_get_app_history", "Get deployment history for an Argo CD application", {
  appName: z.string(),
}, async ({ appName }) => {
  const a = await argoFetch(`/api/v1/applications/${encodeURIComponent(appName)}`);
  return json(a.status?.history?.map(h => ({
    id: h.id, revision: h.revision, deployedAt: h.deployedAt,
    source: { repoURL: h.source?.repoURL, path: h.source?.path, targetRevision: h.source?.targetRevision },
  })));
});

server.tool("argocd_create_application", "Create a new Argo CD application from a Git repo", {
  appName: z.string(),
  project: z.string().optional().default("default"),
  repoURL: z.string().describe("Git repository URL"),
  path: z.string().describe("Path within the repo to the manifests"),
  targetRevision: z.string().optional().default("HEAD"),
  destCluster: z.string().optional().default("https://kubernetes.default.svc"),
  destNamespace: z.string(),
  autoSync: z.boolean().optional().default(false),
  selfHeal: z.boolean().optional().default(false),
  prune: z.boolean().optional().default(false),
}, async ({ appName, project, repoURL, path, targetRevision, destCluster, destNamespace, autoSync, selfHeal, prune }) => {
  const body = {
    metadata: { name: appName },
    spec: {
      project,
      source: { repoURL, path, targetRevision },
      destination: { server: destCluster, namespace: destNamespace },
    },
  };
  if (autoSync) {
    body.spec.syncPolicy = { automated: { selfHeal, prune } };
  }
  const data = await argoFetch("/api/v1/applications", "POST", body);
  return json({ message: `Application ${appName} created`, name: data.metadata.name, syncStatus: data.status?.sync?.status });
});

server.tool("argocd_delete_application", "Delete an Argo CD application", {
  appName: z.string(),
  cascade: z.boolean().optional().default(true).describe("Also delete managed resources"),
}, async ({ appName, cascade }) => {
  await argoFetch(`/api/v1/applications/${encodeURIComponent(appName)}?cascade=${cascade}`, "DELETE");
  return txt(`Application ${appName} deleted (cascade: ${cascade})`);
});

server.tool("argocd_get_app_manifests", "Get the rendered manifests for an Argo CD application", {
  appName: z.string(),
  revision: z.string().optional(),
}, async ({ appName, revision }) => {
  const params = revision ? `?revision=${encodeURIComponent(revision)}` : "";
  const data = await argoFetch(`/api/v1/applications/${encodeURIComponent(appName)}/manifests${params}`);
  return json(data);
});

server.tool("argocd_get_app_diff", "Get the diff between live and desired state", {
  appName: z.string(),
}, async ({ appName }) => {
  const a = await argoFetch(`/api/v1/applications/${encodeURIComponent(appName)}`);
  const diffs = a.status?.resources?.filter(r => r.status === "OutOfSync").map(r => ({
    kind: r.kind, name: r.name, namespace: r.namespace, status: r.status, diff: r.diff,
  }));
  return json({ appName, outOfSyncResources: diffs?.length ?? 0, diffs });
});

server.tool("argocd_list_projects", "List Argo CD projects", {}, async () => {
  const data = await argoFetch("/api/v1/projects");
  return json(data.items?.map(p => ({
    name: p.metadata.name, description: p.spec.description,
    sourceRepos: p.spec.sourceRepos, destinations: p.spec.destinations,
  })));
});

server.tool("argocd_list_repositories", "List configured Git repositories in Argo CD", {}, async () => {
  const data = await argoFetch("/api/v1/repositories");
  return json(data.items?.map(r => ({ repo: r.repo, type: r.type, connectionState: r.connectionState?.status })));
});

await server.connect(new StdioServerTransport());