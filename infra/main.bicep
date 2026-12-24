targetScope = 'resourceGroup'

param location string = resourceGroup().location
param postgresLocation string = location
param environmentName string = 'dev'
@allowed([
  'dev'
  'test'
  'prod-reference'
])
param deploymentMode string = 'dev'
param useExistingFoundation bool = true
param enableStorageSharedKeyAccess bool = false
param enableFoundationLocks bool = true
param deployWorkloads bool = false
param deployMigration bool = deployWorkloads
param deployApplications bool = deployWorkloads

param workspaceName string
param workspaceExistingTags object
param storageName string
param keyVaultName string
param postgresServerName string
param identityName string
param identityPrincipalId string
param webIdentityName string
param migrationIdentityName string
param deploymentIdentityName string
param deploymentIdentityPrincipalId string
param apiBlobRoleAssignmentName string
param apiKeyVaultRoleAssignmentName string
param deploymentContributorRoleAssignmentName string
param deploymentRbacAdministratorRoleAssignmentName string
param deploymentAcrPushRoleAssignmentName string
param actionGroupId string
param containerEnvironmentName string
param registryName string
param applicationInsightsName string
param apiAppName string
param webAppName string
param migrationJobName string
@minLength(2)
@maxLength(32)
param hybridBridgeJobName string = 'scentiq-hybrid-bridge-${environmentName}'
@description('Bounded 2-minute trial cadence for hybrid bridge dispatch and result consumption.')
@allowed(['*/2 * * * *'])
param hybridBridgeCronExpression string = '*/2 * * * *'
@description('Optional Azure Arc managed identity principal for the home worker.')
param hybridWorkerPrincipalId string = ''
@minLength(2)
@maxLength(32)
param pricesJobName string = 'scentiq-prices-${environmentName}'
@description('Shows catalog photos and bottle pictures. Turn off to take them all down at once.')
param catalogPicturesEnabled bool = true
@description('Runs the nightly shop price search. It also needs priceSearchCredentialsSecretUri.')
param pricesEnabled bool = false
@description('Most US dollars the price searches may cost in a calendar month.')
@minValue(0)
@maxValue(250)
param priceMonthlyBudgetUsd int = 15
@description('Key Vault secret URI for the DataForSEO "login:password" pair. Empty keeps the price job undeployed.')
@secure()
param priceSearchCredentialsSecretUri string = ''
param hybridCatalogVersion string = 'catalog-v1'
param hybridAlgorithmVersion string = 'v1'
param recommendationMaxAgeSeconds int = 21600

@description('Existing Azure OpenAI or Foundry account name. Empty disables inference RBAC integration.')
param foundryAccountName string = ''
param foundryResourceGroupName string = resourceGroup().name
@description('Optional existing Foundry project; the application uses the account v1 Responses endpoint.')
param foundryProjectName string = ''
@description('Azure OpenAI account origin or /openai/v1 base URL. Empty enables deterministic Agent fallback.')
param azureOpenAIEndpoint string = ''
@description('Operator-created model deployment supporting Responses and function tools.')
param azureOpenAIDeployment string = ''
param agentEnabled bool = true
param aiRankingShadowEnabled bool = false
param aiRankingTodayEnabled bool = false
param aiRankingWeekEnabled bool = false
param aiRankingDiscoveryEnabled bool = false
param aiRankingLayeringEnabled bool = false
param aiRankingAdvisorEnabled bool = false
@minValue(0)
@maxValue(5)
param aiMonthlyBudgetUsd int = 5
@description('Emergency rollback switch for the faster discovery client experience.')
param fastDiscoveryEnabled bool = true
@description('Emergency rollback switch for premium signed-in interface styling.')
param premiumUiEnabled bool = true
@description('Switch for the Atelier interface. Set to false to return to the previous interface without a code change.')
param atelierUiEnabled bool = true
@description('Frequency in seconds for each synthetic availability check.')
@allowed([900])
param availabilityFrequencySeconds int = 900
@description('One supported Azure region for synthetic availability checks.')
@allowed(['us-tx-sn1-azr'])
param availabilityTestLocation string = 'us-tx-sn1-azr'
@description('Daily Log Analytics ingestion quota in GiB; a quota can cap usage but is not a guaranteed cost stop.')
@allowed(['0.1', '0.5'])
param logDailyQuotaGb string = '0.1'
@description('Log Analytics retention in days.')
@minValue(31)
@maxValue(31)
param logRetentionDays int = 31

param apiImage string = 'scentiqacrdevus.azurecr.io/scentiq-api@sha256:63804207a705c4140ea2be122fc846a05a264beac35be55f29eac23f7d33ff7b'
param webImage string = 'scentiqacrdevus.azurecr.io/scentiq-web@sha256:cd2bcadef061c1b9bf3933623a9de3aefd0b88868f1f6be09808296895ebb3d7'
@secure()
param databaseSecretUri string = ''

// --- Identity provider (Clerk) ----------------------------------------------
// Issuer, audience and authorized parties are public identifiers, so they are
// plain configuration. Only the three credentials below are Key Vault secrets.
// Every value defaults to empty: with no issuer configured the API fails closed
// and refuses protected requests rather than serving them unauthenticated.
@description('Clerk Frontend API URL, used as the token issuer. Empty disables authentication, which fails closed.')
param clerkIssuer string = ''
@description('Expected audience claim on Clerk session tokens.')
param clerkAudience string = ''
@description('Comma-separated authorized parties (azp) accepted on session tokens.')
param clerkAuthorizedParties string = ''
@description('Key Vault secret URI for the Clerk secret key, used server-side to delete an identity.')
@secure()
param clerkSecretKeySecretUri string = ''
@description('Key Vault secret URI for the Clerk webhook signing secret.')
@secure()
param clerkWebhookSecretUri string = ''
@description('Key Vault secret URI for the shared credential guarding the internal identity-event endpoint.')
@secure()
param internalServiceTokenSecretUri string = ''

// --- Calendar connections ---------------------------------------------------
// Only the API talks to Google and Microsoft. Client IDs are public; the client
// secrets and the key sealing stored refresh tokens are Key Vault secrets. An
// empty value leaves that provider unavailable rather than half-configured.
@description('Google OAuth client ID for calendar connections.')
param googleOAuthClientId string = ''
@description('Key Vault secret URI for the Google OAuth client secret.')
@secure()
param googleOAuthClientSecretSecretUri string = ''
@description('Microsoft Entra application (client) ID for Outlook calendar connections.')
param microsoftOAuthClientId string = ''
@description('Key Vault secret URI for the Microsoft Entra client secret.')
@secure()
param microsoftOAuthClientSecretSecretUri string = ''
@description('Key Vault secret URI for the base64 AES-256 key that seals stored calendar refresh tokens.')
@secure()
param integrationTokenEncryptionKeySecretUri string = ''

@secure()
param postgresAdministratorPassword string = ''
param postgresAdministratorLogin string = 'scentiqadmin'
param postgresSkuName string = 'Standard_B1ms'
param postgresTenantId string = tenant().tenantId
param enablePostgresLock bool = true
param postgresAzureServicesFirewallRuleName string
param postgresExistingTags object
param apiMinReplicas int = 1
param apiMaxReplicas int = 2
param webMinReplicas int = 1
param webMaxReplicas int = 2
param commonTags object
@allowed([
  'publicDev'
  'private'
])
param networkMode string = 'publicDev'
param productionApproved bool = false

var workspaceResourceId = resourceId('Microsoft.OperationalInsights/workspaces', workspaceName)

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring-${environmentName}'
  params: {
    location: location
    workspaceName: workspaceName
    applicationInsightsName: applicationInsightsName
    workspaceExistingTags: workspaceExistingTags
    commonTags: commonTags
    logDailyQuotaGb: logDailyQuotaGb
    logRetentionDays: logRetentionDays
  }
}

module identity 'modules/identity.bicep' = if (!useExistingFoundation) {
  name: 'identity-${environmentName}'
  params: { location: location, identityName: identityName, commonTags: commonTags }
}

module adoptedIdentity 'modules/adopted-identity.bicep' = if (useExistingFoundation) {
  name: 'adopted-identity-${environmentName}'
  params: { identityName: identityName, commonTags: commonTags }
}

module webIdentity 'modules/identity.bicep' = {
  name: 'web-identity-${environmentName}'
  params: { location: location, identityName: webIdentityName, commonTags: commonTags }
}

module migrationIdentity 'modules/identity.bicep' = {
  name: 'migration-identity-${environmentName}'
  params: { location: location, identityName: migrationIdentityName, commonTags: commonTags }
}

module deploymentIdentity 'modules/adopted-identity.bicep' = {
  name: 'deployment-identity-${environmentName}'
  params: { identityName: deploymentIdentityName, commonTags: commonTags }
}

module githubFederation 'modules/federated-identity.bicep' = {
  name: 'github-federation-${environmentName}'
  params: { identityName: deploymentIdentityName }
}

module registry 'modules/registry.bicep' = {
  name: 'registry-${environmentName}'
  params: { location: location, registryName: registryName, useExisting: useExistingFoundation, commonTags: commonTags }
}

module storage 'modules/storage.bicep' = {
  name: 'storage-${environmentName}'
  params: {
    location: location
    storageName: storageName
    commonTags: commonTags
    workspaceResourceId: workspaceResourceId
    enableStorageSharedKeyAccess: enableStorageSharedKeyAccess
    enableFoundationLocks: enableFoundationLocks
  }
}

module keyVault 'modules/key-vault.bicep' = {
  name: 'key-vault-${environmentName}'
  params: {
    location: location
    vaultName: keyVaultName
    useExisting: useExistingFoundation
    commonTags: commonTags
    workspaceResourceId: workspaceResourceId
    enableFoundationLocks: enableFoundationLocks
  }
}

var registryLoginServer = '${registryName}.azurecr.io'
var storageBlobEndpoint = 'https://${storageName}.blob.${environment().suffixes.storage}/'
var keyVaultUri = 'https://${keyVaultName}${environment().suffixes.keyvaultDns}/'

resource registryResource 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource storageResource 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: storageName
}

resource blobServiceResource 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' existing = {
  parent: storageResource
  name: 'default'
}

resource systemContainerResource 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' existing = {
  parent: blobServiceResource
  name: 'system'
}

resource queueServiceResource 'Microsoft.Storage/storageAccounts/queueServices@2023-05-01' existing = {
  parent: storageResource
  name: 'default'
}

resource hybridJobsQueueResource 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' existing = {
  parent: queueServiceResource
  name: 'hybrid-jobs'
}

resource hybridResultsQueueResource 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' existing = {
  parent: queueServiceResource
  name: 'hybrid-results'
}

resource hybridPoisonQueueResource 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' existing = {
  parent: queueServiceResource
  name: 'hybrid-jobs-poison'
}

resource keyVaultResource 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

var acrPullRoleDefinitionId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
var storageBlobDataContributorRoleDefinitionId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
var storageQueueDataContributorRoleDefinitionId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '974c5e8b-45b9-4653-ba55-5f855dd0fb88')
var keyVaultSecretsUserRoleDefinitionId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')
var contributorRoleDefinitionId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'b24988ac-6180-42a0-ab88-20f7382dd24c')
var roleBasedAccessControlAdministratorRoleDefinitionId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'f58310d9-a9f6-439a-9e8d-f62e7b41a168')
var acrPushRoleDefinitionId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '8311e382-0749-4cb8-b61a-304f252e45ec')

resource freshAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!useExistingFoundation) {
  name: guid(registryResource.id, identityName, acrPullRoleDefinitionId)
  scope: registryResource
  dependsOn: [registry]
  properties: {
    principalId: identity!.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: acrPullRoleDefinitionId
  }
}

resource freshBlobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!useExistingFoundation) {
  name: guid(storageResource.id, identityName, storageBlobDataContributorRoleDefinitionId)
  scope: storageResource
  dependsOn: [storage]
  properties: {
    principalId: identity!.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageBlobDataContributorRoleDefinitionId
  }
}

resource freshKeyVaultSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!useExistingFoundation) {
  name: guid(keyVaultResource.id, identityName, keyVaultSecretsUserRoleDefinitionId)
  scope: keyVaultResource
  dependsOn: [keyVault]
  properties: {
    principalId: identity!.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: keyVaultSecretsUserRoleDefinitionId
  }
}

resource adoptedAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (useExistingFoundation) {
  name: guid(registryResource.id, identityPrincipalId, 'AcrPull')
  scope: registryResource
  properties: {
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: acrPullRoleDefinitionId
  }
}

resource adoptedBlobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (useExistingFoundation) {
  name: apiBlobRoleAssignmentName
  scope: storageResource
  properties: {
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageBlobDataContributorRoleDefinitionId
  }
}

resource apiQueueContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storageResource.id, identityName, storageQueueDataContributorRoleDefinitionId)
  scope: storageResource
  properties: {
    principalId: useExistingFoundation ? identityPrincipalId : identity!.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageQueueDataContributorRoleDefinitionId
  }
}

resource hybridWorkerBlobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(hybridWorkerPrincipalId)) {
  name: guid(systemContainerResource.id, hybridWorkerPrincipalId, storageBlobDataContributorRoleDefinitionId)
  scope: systemContainerResource
  dependsOn: [storage]
  properties: {
    principalId: hybridWorkerPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageBlobDataContributorRoleDefinitionId
  }
}

resource hybridWorkerJobsQueueContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(hybridWorkerPrincipalId)) {
  name: guid(hybridJobsQueueResource.id, hybridWorkerPrincipalId, storageQueueDataContributorRoleDefinitionId)
  scope: hybridJobsQueueResource
  dependsOn: [storage]
  properties: {
    principalId: hybridWorkerPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageQueueDataContributorRoleDefinitionId
  }
}

resource hybridWorkerResultsQueueContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(hybridWorkerPrincipalId)) {
  name: guid(hybridResultsQueueResource.id, hybridWorkerPrincipalId, storageQueueDataContributorRoleDefinitionId)
  scope: hybridResultsQueueResource
  dependsOn: [storage]
  properties: {
    principalId: hybridWorkerPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageQueueDataContributorRoleDefinitionId
  }
}

resource hybridWorkerPoisonQueueContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(hybridWorkerPrincipalId)) {
  name: guid(hybridPoisonQueueResource.id, hybridWorkerPrincipalId, storageQueueDataContributorRoleDefinitionId)
  scope: hybridPoisonQueueResource
  dependsOn: [storage]
  properties: {
    principalId: hybridWorkerPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageQueueDataContributorRoleDefinitionId
  }
}

resource adoptedKeyVaultSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (useExistingFoundation) {
  name: apiKeyVaultRoleAssignmentName
  scope: keyVaultResource
  properties: {
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: keyVaultSecretsUserRoleDefinitionId
  }
}

resource webAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registryResource.id, webIdentityName, acrPullRoleDefinitionId)
  scope: registryResource
  dependsOn: [registry]
  properties: {
    principalId: webIdentity.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: acrPullRoleDefinitionId
  }
}

resource migrationAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registryResource.id, migrationIdentityName, acrPullRoleDefinitionId)
  scope: registryResource
  dependsOn: [registry]
  properties: {
    principalId: migrationIdentity.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: acrPullRoleDefinitionId
  }
}

resource migrationKeyVaultSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVaultResource.id, migrationIdentityName, keyVaultSecretsUserRoleDefinitionId)
  scope: keyVaultResource
  dependsOn: [keyVault]
  properties: {
    principalId: migrationIdentity.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: keyVaultSecretsUserRoleDefinitionId
  }
}

// The web app holds the Clerk server credentials and the internal service
// token as Key Vault-backed secrets, so its identity needs to read them. The
// API and migration identities already had this; the web one did not, because
// until now the web app referenced no secrets at all. Without it the revision
// fails to provision with "unable to fetch secret using Managed identity".
resource webKeyVaultSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVaultResource.id, webIdentityName, keyVaultSecretsUserRoleDefinitionId)
  scope: keyVaultResource
  dependsOn: [keyVault]
  properties: {
    principalId: webIdentity.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: keyVaultSecretsUserRoleDefinitionId
  }
}

resource deploymentContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: deploymentContributorRoleAssignmentName
  properties: {
    principalId: deploymentIdentityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: contributorRoleDefinitionId
  }
}

resource deploymentRoleBasedAccessControlAdministrator 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: deploymentRbacAdministratorRoleAssignmentName
  properties: {
    principalId: deploymentIdentityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleBasedAccessControlAdministratorRoleDefinitionId
  }
}

resource deploymentAcrPush 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: deploymentAcrPushRoleAssignmentName
  scope: registryResource
  dependsOn: [registry]
  properties: {
    principalId: deploymentIdentityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: acrPushRoleDefinitionId
  }
}

module postgres 'modules/postgres.bicep' = {
  name: 'postgres-${environmentName}'
  params: {
    location: postgresLocation
    serverName: postgresServerName
    useExisting: useExistingFoundation
    administratorLogin: postgresAdministratorLogin
    administratorPassword: postgresAdministratorPassword
    skuName: postgresSkuName
    tenantId: postgresTenantId
    workspaceResourceId: workspaceResourceId
    enablePostgresLock: enablePostgresLock
    allowAzureServicesFirewallRule: deploymentMode == 'dev' && networkMode == 'publicDev'
    azureServicesFirewallRuleName: postgresAzureServicesFirewallRuleName
    existingTags: postgresExistingTags
    commonTags: commonTags
  }
}

module containerEnvironment 'modules/container-environment.bicep' = {
  name: 'container-environment-${environmentName}'
  dependsOn: [monitoring]
  params: {
    location: location
    environmentName: containerEnvironmentName
    useExisting: useExistingFoundation
    workspaceResourceId: workspaceResourceId
    commonTags: commonTags
  }
}

module api 'modules/container-app.bicep' = if (deployApplications) {
  name: 'api-${environmentName}'
  params: {
    location: location
    name: apiAppName
    environmentId: containerEnvironment.outputs.id
    identityId: useExistingFoundation ? adoptedIdentity!.outputs.id : identity!.outputs.id
    registryServer: registryLoginServer
    image: apiImage
    targetPort: 8000
    externalIngress: false
    // Leave room for bursts below the per-process database pool limit.
    httpConcurrency: 6
    minReplicas: apiMinReplicas
    maxReplicas: apiMaxReplicas
    cpu: '0.5'
    memory: '1Gi'
    applicationInsightsConnectionString: monitoring.outputs.applicationInsightsConnectionString
    databaseSecretUri: databaseSecretUri
    commonTags: commonTags
    // The API verifies session tokens itself, so it needs the issuer config and
    // the internal service credential, but never a Clerk client key.
    keyVaultSecrets: [
      {
        name: 'internal-service-token'
        envVar: 'INTERNAL_SERVICE_TOKEN'
        keyVaultUrl: internalServiceTokenSecretUri
      }
      {
        name: 'google-oauth-client-secret'
        envVar: 'GOOGLE_OAUTH_CLIENT_SECRET'
        keyVaultUrl: googleOAuthClientSecretSecretUri
      }
      {
        name: 'microsoft-oauth-client-secret'
        envVar: 'MICROSOFT_OAUTH_CLIENT_SECRET'
        keyVaultUrl: microsoftOAuthClientSecretSecretUri
      }
      {
        name: 'integration-token-encryption-key'
        envVar: 'INTEGRATION_TOKEN_ENCRYPTION_KEY'
        keyVaultUrl: integrationTokenEncryptionKeySecretUri
      }
    ]
    environmentVariables: [
      { name: 'SCENTIQ_ENV', value: environmentName }
      { name: 'HYBRID_CATALOG_VERSION', value: hybridCatalogVersion }
      { name: 'HYBRID_ALGORITHM_VERSION', value: hybridAlgorithmVersion }
      { name: 'RECOMMENDATION_MAX_AGE_SECONDS', value: string(recommendationMaxAgeSeconds) }
      { name: 'AGENT_ENABLED', value: string(agentEnabled) }
      { name: 'AI_RANKING_SHADOW_ENABLED', value: string(aiRankingShadowEnabled) }
      { name: 'AI_RANKING_TODAY_ENABLED', value: string(aiRankingTodayEnabled) }
      { name: 'AI_RANKING_WEEK_ENABLED', value: string(aiRankingWeekEnabled) }
      { name: 'AI_RANKING_DISCOVERY_ENABLED', value: string(aiRankingDiscoveryEnabled) }
      { name: 'AI_RANKING_LAYERING_ENABLED', value: string(aiRankingLayeringEnabled) }
      { name: 'AI_RANKING_ADVISOR_ENABLED', value: string(aiRankingAdvisorEnabled) }
      { name: 'AI_MONTHLY_BUDGET_USD', value: string(aiMonthlyBudgetUsd) }
      // List prices of the model in inference.bicep. Change them together.
      { name: 'AI_INPUT_USD_PER_MILLION', value: '0.825' }
      { name: 'AI_OUTPUT_USD_PER_MILLION', value: '4.95' }
      { name: 'AZURE_OPENAI_ENDPOINT', value: azureOpenAIEndpoint }
      { name: 'AZURE_OPENAI_DEPLOYMENT', value: azureOpenAIDeployment }
      { name: 'AGENT_PROMPT_VERSION', value: 'scentiq-agent-v3' }
      { name: 'AGENT_MAX_TOOL_CALLS', value: '6' }
      { name: 'AGENT_MAX_TURNS', value: '4' }
      { name: 'AGENT_TIMEOUT_SECONDS', value: '45' }
      { name: 'AGENT_REASONING_EFFORT', value: 'low' }
      { name: 'CUSTOM_IMAGE_CONTAINER', value: 'uploads' }
      { name: 'CORS_ORIGINS', value: 'https://${webAppName}.${containerEnvironment.outputs.defaultDomain}' }
      { name: 'DEMO_USER_ID', value: '00000000-0000-4000-8000-000000000001' }
      { name: 'AZURE_CLIENT_ID', value: useExistingFoundation ? adoptedIdentity!.outputs.clientId : identity!.outputs.clientId }
      { name: 'AZURE_STORAGE_ACCOUNT_URL', value: storageBlobEndpoint }
      { name: 'AZURE_KEY_VAULT_URL', value: keyVaultUri }
      { name: 'CLERK_ISSUER', value: clerkIssuer }
      { name: 'CLERK_AUDIENCE', value: clerkAudience }
      { name: 'CLERK_AUTHORIZED_PARTIES', value: clerkAuthorizedParties }
      // OAuth providers redirect the browser back to the web app, never the API.
      { name: 'PUBLIC_APP_URL', value: 'https://${webAppName}.${containerEnvironment.outputs.defaultDomain}' }
      { name: 'GOOGLE_OAUTH_CLIENT_ID', value: googleOAuthClientId }
      { name: 'MICROSOFT_OAUTH_CLIENT_ID', value: microsoftOAuthClientId }
    ]
  }
}

module agentAccess 'modules/agent-access.bicep' = if ((agentEnabled || aiRankingTodayEnabled || aiRankingWeekEnabled || aiRankingDiscoveryEnabled || aiRankingLayeringEnabled || aiRankingAdvisorEnabled) && !empty(foundryAccountName)) {
  name: 'agent-access-${environmentName}'
  scope: resourceGroup(foundryResourceGroupName)
  params: {
    accountName: foundryAccountName
    projectName: foundryProjectName
    apiPrincipalId: useExistingFoundation ? adoptedIdentity!.outputs.principalId : identity!.outputs.principalId
  }
}

module web 'modules/container-app.bicep' = if (deployApplications) {
  name: 'web-${environmentName}'
  // The revision reads its secrets from Key Vault while provisioning, so the
  // identity must already hold the role by then.
  dependsOn: [
    webKeyVaultSecretsUser
  ]
  params: {
    location: location
    name: webAppName
    environmentId: containerEnvironment.outputs.id
    identityId: webIdentity.outputs.id
    registryServer: registryLoginServer
    image: webImage
    targetPort: 3000
    externalIngress: true
    httpConcurrency: 10
    minReplicas: webMinReplicas
    maxReplicas: webMaxReplicas
    cpu: '0.5'
    memory: '1Gi'
    applicationInsightsConnectionString: monitoring.outputs.applicationInsightsConnectionString
    // The browser only ever talks to the web app, so this is where the Clerk
    // server credentials and the webhook signing secret belong. The publishable
    // key is baked into the image at build time, not injected here.
    keyVaultSecrets: [
      {
        name: 'clerk-secret-key'
        envVar: 'CLERK_SECRET_KEY'
        keyVaultUrl: clerkSecretKeySecretUri
      }
      {
        name: 'clerk-webhook-secret'
        envVar: 'CLERK_WEBHOOK_SECRET'
        keyVaultUrl: clerkWebhookSecretUri
      }
      {
        name: 'internal-service-token'
        envVar: 'INTERNAL_SERVICE_TOKEN'
        keyVaultUrl: internalServiceTokenSecretUri
      }
    ]
    environmentVariables: [
      { name: 'PUBLIC_APP_URL', value: 'https://${webAppName}.${containerEnvironment.outputs.defaultDomain}' }
      { name: 'API_INTERNAL_URL', value: 'https://${api!.outputs.fqdn}' }
      { name: 'NEXT_PUBLIC_CATALOG_REMOTE_IMAGES', value: catalogPicturesEnabled ? 'true' : 'false' }
      { name: 'SCENTIQ_FAST_DISCOVERY_ENABLED', value: string(fastDiscoveryEnabled) }
      { name: 'SCENTIQ_PREMIUM_UI_ENABLED', value: string(premiumUiEnabled) }
      { name: 'SCENTIQ_ATELIER_UI_ENABLED', value: string(atelierUiEnabled) }
      { name: 'NEXT_PUBLIC_CLERK_SIGN_IN_URL', value: '/sign-in' }
      { name: 'NEXT_PUBLIC_CLERK_SIGN_UP_URL', value: '/sign-up' }
    ]
    commonTags: commonTags
  }
}

module migration 'modules/migration-job.bicep' = if (deployMigration) {
  name: 'migration-${environmentName}'
  params: {
    location: location
    name: migrationJobName
    environmentId: containerEnvironment.outputs.id
    identityId: migrationIdentity.outputs.id
    registryServer: registryLoginServer
    image: apiImage
    applicationInsightsConnectionString: monitoring.outputs.applicationInsightsConnectionString
    databaseSecretUri: databaseSecretUri
    commonTags: commonTags
  }
}

module hybridBridge 'modules/scheduled-hybrid-bridge.bicep' = if (deployApplications) {
  name: 'hybrid-bridge-${environmentName}'
  params: {
    location: location
    name: hybridBridgeJobName
    environmentId: containerEnvironment.outputs.id
    identityId: useExistingFoundation ? adoptedIdentity!.outputs.id : identity!.outputs.id
    identityClientId: useExistingFoundation ? adoptedIdentity!.outputs.clientId : identity!.outputs.clientId
    registryServer: registryLoginServer
    image: apiImage
    environmentName: environmentName
    catalogVersion: hybridCatalogVersion
    cronExpression: hybridBridgeCronExpression
    storageAccountUrl: storageBlobEndpoint
    applicationInsightsConnectionString: monitoring.outputs.applicationInsightsConnectionString
    databaseSecretUri: databaseSecretUri
    commonTags: commonTags
  }
}

module prices 'modules/scheduled-prices.bicep' = if (deployApplications && pricesEnabled && !empty(priceSearchCredentialsSecretUri)) {
  name: 'prices-${environmentName}'
  params: {
    location: location
    name: pricesJobName
    environmentId: containerEnvironment.outputs.id
    identityId: useExistingFoundation ? adoptedIdentity!.outputs.id : identity!.outputs.id
    registryServer: registryLoginServer
    image: apiImage
    environmentName: environmentName
    monthlyBudgetUsd: priceMonthlyBudgetUsd
    applicationInsightsConnectionString: monitoring.outputs.applicationInsightsConnectionString
    databaseSecretUri: databaseSecretUri
    searchCredentialsSecretUri: priceSearchCredentialsSecretUri
    commonTags: commonTags
  }
}

// The adopted development web app already exists when workload deployment is
// disabled. Referencing it lets synthetic monitoring be deployed without
// mutating a workload revision.
resource adoptedWebAppForMonitoring 'Microsoft.App/containerApps@2025-01-01' existing = if (!deployApplications) {
  name: webAppName
}

var availabilityWebFqdn = deployApplications ? web!.outputs.fqdn : adoptedWebAppForMonitoring!.properties.configuration.ingress.fqdn

module availabilityTests 'modules/availability-test.bicep' = {
  name: 'availability-tests-${environmentName}'
  params: {
    location: location
    environmentName: environmentName
    webFqdn: availabilityWebFqdn
    applicationInsightsResourceId: monitoring.outputs.applicationInsightsResourceId
    frequencySeconds: availabilityFrequencySeconds
    locationId: availabilityTestLocation
    commonTags: commonTags
  }
}

module observabilityWorkbook 'modules/workbook.bicep' = {
  name: 'observability-workbook-${environmentName}'
  params: {
    location: location
    environmentName: environmentName
    workspaceResourceId: monitoring.outputs.workspaceResourceId
    applicationInsightsResourceId: monitoring.outputs.applicationInsightsResourceId
    containerEnvironmentResourceId: containerEnvironment.outputs.id
    webAppResourceId: resourceId('Microsoft.App/containerApps', webAppName)
    apiAppResourceId: resourceId('Microsoft.App/containerApps', apiAppName)
    migrationJobResourceId: resourceId('Microsoft.App/jobs', migrationJobName)
    postgresResourceId: postgres.outputs.alertScope
    commonTags: commonTags
  }
}

module alerting 'modules/alerting.bicep' = {
  name: 'alerting-${environmentName}'
  params: {
    location: location
    environmentName: environmentName
    workspaceResourceId: monitoring.outputs.workspaceResourceId
    applicationInsightsResourceId: monitoring.outputs.applicationInsightsResourceId
    actionGroupId: actionGroupId
    containerEnvironmentName: containerEnvironmentName
    webAppName: webAppName
    apiAppName: apiAppName
    migrationJobName: migrationJobName
    hybridBridgeJobName: hybridBridgeJobName
    enableHybridBridge: deployApplications
    postgresServerName: postgresServerName
    postgresLocation: postgresLocation
    commonTags: commonTags
  }
  dependsOn: [hybridBridge]
}

output registryLoginServer string = registryLoginServer
output governanceActionGroupId string = actionGroupId
output workspaceResourceId string = monitoring.outputs.workspaceResourceId
output applicationInsightsResourceId string = monitoring.outputs.applicationInsightsResourceId
@secure()
output applicationInsightsConnectionString string = monitoring.outputs.applicationInsightsConnectionString
output availabilityTestIds array = [
  availabilityTests.outputs.apiStatusTestId
]
output observabilityWorkbookId string = observabilityWorkbook.outputs.workbookId
output observabilityAlertIds array = alerting.outputs.alertIds
output observabilityDiagnosticSettingIds array = alerting.outputs.diagnosticSettingIds
output apiFqdn string = deployApplications ? api!.outputs.fqdn : ''
output webFqdn string = deployApplications ? web!.outputs.fqdn : ''
output migrationJob string = deployMigration ? migration!.outputs.name : ''
output hybridBridgeJob string = deployApplications ? hybridBridge!.outputs.name : ''
output selectedNetworkMode string = networkMode
output productionDeploymentApproved bool = productionApproved
output postgresLockEnabled bool = enablePostgresLock
output apiIdentity object = {
  id: useExistingFoundation ? adoptedIdentity!.outputs.id : identity!.outputs.id
  clientId: useExistingFoundation ? adoptedIdentity!.outputs.clientId : identity!.outputs.clientId
  principalId: useExistingFoundation ? adoptedIdentity!.outputs.principalId : identity!.outputs.principalId
}
output webIdentity object = {
  id: webIdentity.outputs.id
  clientId: webIdentity.outputs.clientId
  principalId: webIdentity.outputs.principalId
}
output migrationIdentity object = {
  id: migrationIdentity.outputs.id
  clientId: migrationIdentity.outputs.clientId
  principalId: migrationIdentity.outputs.principalId
}
output deploymentIdentity object = {
  id: deploymentIdentity.outputs.id
  clientId: deploymentIdentity.outputs.clientId
  principalId: deploymentIdentity.outputs.principalId
}
output storage object = {
  id: storage.outputs.id
  blobEndpoint: storage.outputs.blobEndpoint
  containerIds: storage.outputs.containerIds
  hybridQueueIds: storage.outputs.hybridQueueIds
}
output keyVault object = {
  id: keyVault.outputs.id
  uri: keyVault.outputs.uri
}
output postgres object = {
  id: postgres.outputs.id
  fqdn: postgres.outputs.fqdn
  databaseName: postgres.outputs.databaseName
  alertScope: postgres.outputs.alertScope
}
