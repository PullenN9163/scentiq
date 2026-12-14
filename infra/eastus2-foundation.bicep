targetScope = 'resourceGroup'

// Offline migration candidate. This template creates no applications, credentials
// for workloads, firewall exceptions, job triggers or cross-environment grants.
@secure()
@minLength(16)
param administratorPassword string

assert targetGroup = resourceGroup().name == 'scentiq-rg-dev-eus2'
assert targetRegion = resourceGroup().location == 'eastus2'

var location = 'eastus2'
var tags = {
  Project: 'scentiq'
  environment: 'development'
  'managed-by': 'bicep'
}

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring-eus2'
  params: {
    location: location
    workspaceName: 'scentiq-law-dev-eus2'
    applicationInsightsName: 'scentiq-appi-dev-eus2'
    workspaceExistingTags: {}
    commonTags: tags
  }
}

module environment 'modules/container-environment.bicep' = {
  name: 'environment-eus2'
  params: {
    location: location
    environmentName: 'scentiq-cae-dev-eus2'
    useExisting: false
    workspaceResourceId: monitoring.outputs.workspaceResourceId
    commonTags: tags
  }
}

module database 'modules/postgres-fresh-server.bicep' = {
  name: 'postgres-eus2'
  params: {
    location: location
    serverName: 'scentiq-pg-dev-eus2'
    administratorLogin: 'scentiqadmin'
    administratorPassword: administratorPassword
    tenantId: tenant().tenantId
    skuName: 'Standard_B1ms'
    availabilityZone: '2'
    commonTags: tags
  }
}

module settings 'modules/postgres-settings.bicep' = {
  name: 'settings-eus2'
  params: {
    serverName: 'scentiq-pg-dev-eus2'
    workspaceResourceId: monitoring.outputs.workspaceResourceId
    enablePostgresLock: false
    allowAzureServicesFirewallRule: false
    azureServicesFirewallRuleName: 'disabled'
  }
  dependsOn: [database]
}

module registry 'modules/registry.bicep' = {
  name: 'registry-eus2'
  params: {
    location: location
    registryName: 'scentiqacrdeveus2'
    useExisting: false
    commonTags: tags
  }
}

module storage 'modules/storage.bicep' = {
  name: 'storage-eus2'
  params: {
    location: location
    storageName: 'scentiqstrgdeveus2'
    workspaceResourceId: monitoring.outputs.workspaceResourceId
    enableStorageSharedKeyAccess: false
    enableFoundationLocks: false
    commonTags: tags
  }
}

module vault 'modules/key-vault.bicep' = {
  name: 'vault-eus2'
  params: {
    location: location
    vaultName: 'scentiq-kv-dev-eus2'
    useExisting: false
    workspaceResourceId: monitoring.outputs.workspaceResourceId
    enableFoundationLocks: false
    commonTags: tags
  }
}

module identities 'modules/identity.bicep' = [for role in ['api', 'web', 'migrate', 'github-deploy']: {
  name: 'identity-${role}-eus2'
  params: {
    location: location
    identityName: 'scentiq-${role}-id-dev-eus2'
    commonTags: tags
  }
}]
