import axios from "axios";

const BASE = "https://api.getpostman.com";

export function createPostmanClient(apiKey) {
  const http = axios.create({
    baseURL: BASE,
    headers: { "X-Api-Key": apiKey, "Content-Type": "application/json" },
  });

  return {
    // ── Collections ──
    async listCollections(workspace) {
      const params = workspace ? { workspace } : {};
      const { data } = await http.get("/collections", { params });
      return data.collections;
    },

    async getCollection(collectionId) {
      const { data } = await http.get(`/collections/${collectionId}`);
      return data.collection;
    },

    async createCollection(collection, workspace) {
      const body = { collection };
      const params = workspace ? { workspace } : {};
      const { data } = await http.post("/collections", body, { params });
      return data.collection;
    },

    async updateCollection(collectionId, collection) {
      const { data } = await http.put(`/collections/${collectionId}`, { collection });
      return data.collection;
    },

    async deleteCollection(collectionId) {
      const { data } = await http.delete(`/collections/${collectionId}`);
      return data;
    },

    // ── Environments ──
    async listEnvironments(workspace) {
      const params = workspace ? { workspace } : {};
      const { data } = await http.get("/environments", { params });
      return data.environments;
    },

    async getEnvironment(envId) {
      const { data } = await http.get(`/environments/${envId}`);
      return data.environment;
    },

    async createEnvironment(environment, workspace) {
      const body = { environment };
      const params = workspace ? { workspace } : {};
      const { data } = await http.post("/environments", body, { params });
      return data.environment;
    },

    async updateEnvironment(envId, environment) {
      const { data } = await http.put(`/environments/${envId}`, { environment });
      return data.environment;
    },

    // ── Workspaces ──
    async listWorkspaces() {
      const { data } = await http.get("/workspaces");
      return data.workspaces;
    },

    async getWorkspace(workspaceId) {
      const { data } = await http.get(`/workspaces/${workspaceId}`);
      return data.workspace;
    },
  };
}
