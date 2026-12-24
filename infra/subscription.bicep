targetScope = 'subscription'

param resourceGroupName string
param location string
param postgresLocation string = location
param environmentName string = 'dev'
param owner string
param costCenter string
param dataClassification string
@secure()
param alertEmails string
param budgetAmount int = 50
@allowed([
  'dev'
  'test'
  'prod-reference'
])
param deploymentMode string = 'dev'
@allowed([
  'publicDev'
  'private'
])
param networkMode string = 'publicDev'
param productionApproved bool = false

param useExistingFoundation bool = true
param enableStorageSharedKeyAccess bool = false
param enableFoundationLocks bool = true
param enablePostgresLock bool = true
@description('''
Creates the subscription-scope custom role and its assignment to the deployment
identity. Writing either requires Microsoft.Authorization permission at
subscription scope, which the deployment identity deliberately does not hold —
it is granted RBAC administration only within its own resource group. A
privileged operator therefore runs this once during bootstrap, and routine
deployments leave it false so they do not attempt a write that must fail.
''')
param deploySubscriptionRbac bool = false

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
param containerEnvironmentName string
param registryName string
param applicationInsightsName string
param apiAppName string
param webAppName string
param migrationJobName string
@minLength(2)
@maxLength(32)
param hybridBridgeJobName string = 'scentiq-hybrid-bridge-${environmentName}'
param hybridWorkerPrincipalId string = ''
@minLength(2)
@maxLength(32)
param pricesJobName string = 'scentiq-prices-${environmentName}'
param catalogPicturesEnabled bool = true
param pricesEnabled bool = false
@minValue(0)
@maxValue(250)
param priceMonthlyBudgetUsd int = 15
@secure()
param priceSearchCredentialsSecretUri string = ''
param hybridCatalogVersion string = 'catalog-v1'
param hybridAlgorithmVersion string = 'v1'
param recommendationMaxAgeSeconds int = 21600
param foundryAccountName string = ''
param foundryResourceGroupName string = resourceGroupName
param foundryProjectName string = ''
param azureOpenAIEndpoint string = ''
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

param apiImage string
param webImage string
@secure()
param databaseSecretUri string = ''

// --- Identity provider (Clerk) ----------------------------------------------
// Issuer, audience and authorized parties are public identifiers. Only the
// three credentials are Key Vault secret URIs. All default to empty so the API
// fails closed rather than serving protected routes unauthenticated.
param clerkIssuer string = ''
param clerkAudience string = ''
param clerkAuthorizedParties string = ''
@secure()
param clerkSecretKeySecretUri string = ''
@secure()
param clerkWebhookSecretUri string = ''
@secure()
param internalServiceTokenSecretUri string = ''

// --- Calendar connections ---------------------------------------------------
// OAuth client IDs are public identifiers; client secrets and the refresh-token
// encryption key are Key Vault secret URIs. Empty leaves a provider unavailable.
param googleOAuthClientId string = ''
@secure()
param googleOAuthClientSecretSecretUri string = ''
param microsoftOAuthClientId string = ''
@secure()
param microsoftOAuthClientSecretSecretUri string = ''
@secure()
param integrationTokenEncryptionKeySecretUri string = ''

@secure()
param postgresAdministratorPassword string = ''
param postgresAdministratorLogin string = 'scentiqadmin'
param postgresSkuName string = 'Standard_B1ms'
param postgresTenantId string = tenant().tenantId
param postgresAzureServicesFirewallRuleName string
param postgresExistingTags object
param apiMinReplicas int = 1
param apiMaxReplicas int = 2
param webMinReplicas int = 1
param webMaxReplicas int = 2

assert productionGate = environmentName != 'prod' || productionApproved

var commonTags = {
  application: 'scentiq'
  environment: environmentName
  owner: owner
  'cost-center': costCenter
  'managed-by': 'bicep'
  'data-classification': dataClassification
}

var subscriptionDeploymentRoleDefinitionName = guid(subscription().id, 'scentiq-subscription-deployment-runner')

resource subscriptionDeploymentRoleDefinition 'Microsoft.Authorization/roleDefinitions@2022-04-01' = if (deploySubscriptionRbac) {
  name: subscriptionDeploymentRoleDefinitionName
  properties: {
    roleName: 'ScentIQ Subscription Deployment Runner'
    description: 'Allows the ScentIQ deployment identity to create and inspect subscription deployment records without granting resource mutation outside its resource-group assignments.'
    type: 'CustomRole'
    permissions: [
      {
        actions: [
          'Microsoft.Resources/deployments/*'
          'Microsoft.Resources/subscriptions/resourceGroups/read'
        ]
        notActions: []
        dataActions: []
        notDataActions: []
      }
    ]
    assignableScopes: [
      subscription().id
    ]
  }
}

resource subscriptionDeploymentRoleAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (deploySubscriptionRbac) {
  name: guid(subscription().id, deploymentIdentityPrincipalId, subscriptionDeploymentRoleDefinition!.id)
  properties: {
    roleDefinitionId: subscriptionDeploymentRoleDefinition!.id
    principalId: deploymentIdentityPrincipalId
    principalType: 'ServicePrincipal'
  }
}

resource resourceGroup 'Microsoft.Resources/resourceGroups@2024-03-01' existing = {
  name: resourceGroupName
}

module resourceGroupTags 'modules/resource-group-tags.bicep' = {
  name: 'resource-group-tags-${environmentName}'
  scope: resourceGroup
  params: {
    commonTags: commonTags
  }
}

module governance 'modules/governance.bicep' = {
  name: 'governance-${environmentName}'
  scope: resourceGroup
  params: {
    environmentName: environmentName
    alertEmails: split(alertEmails, ',')
    budgetAmount: budgetAmount
    commonTags: commonTags
  }
}

module platform 'main.bicep' = {
  name: 'platform-${environmentName}'
  scope: resourceGroup
  params: {
    location: location
    postgresLocation: postgresLocation
    environmentName: environmentName
    deploymentMode: deploymentMode
    useExistingFoundation: useExistingFoundation
    enableStorageSharedKeyAccess: enableStorageSharedKeyAccess
    enableFoundationLocks: enableFoundationLocks
    enablePostgresLock: enablePostgresLock
    deployWorkloads: deployWorkloads
    deployMigration: deployMigration
    deployApplications: deployApplications
    workspaceName: workspaceName
    workspaceExistingTags: workspaceExistingTags
    storageName: storageName
    keyVaultName: keyVaultName
    postgresServerName: postgresServerName
    identityName: identityName
    identityPrincipalId: identityPrincipalId
    webIdentityName: webIdentityName
    migrationIdentityName: migrationIdentityName
    deploymentIdentityName: deploymentIdentityName
    deploymentIdentityPrincipalId: deploymentIdentityPrincipalId
    apiBlobRoleAssignmentName: apiBlobRoleAssignmentName
    apiKeyVaultRoleAssignmentName: apiKeyVaultRoleAssignmentName
    deploymentContributorRoleAssignmentName: deploymentContributorRoleAssignmentName
    deploymentRbacAdministratorRoleAssignmentName: deploymentRbacAdministratorRoleAssignmentName
    deploymentAcrPushRoleAssignmentName: deploymentAcrPushRoleAssignmentName
    actionGroupId: '${subscription().id}/resourceGroups/${resourceGroupName}/providers/Microsoft.Insights/actionGroups/scentiq-ag-${environmentName}-eus'
    containerEnvironmentName: containerEnvironmentName
    registryName: registryName
    applicationInsightsName: applicationInsightsName
    apiAppName: apiAppName
    webAppName: webAppName
    migrationJobName: migrationJobName
    hybridBridgeJobName: hybridBridgeJobName
    hybridWorkerPrincipalId: hybridWorkerPrincipalId
    pricesJobName: pricesJobName
    catalogPicturesEnabled: catalogPicturesEnabled
    pricesEnabled: pricesEnabled
    priceMonthlyBudgetUsd: priceMonthlyBudgetUsd
    priceSearchCredentialsSecretUri: priceSearchCredentialsSecretUri
    hybridCatalogVersion: hybridCatalogVersion
    hybridAlgorithmVersion: hybridAlgorithmVersion
    recommendationMaxAgeSeconds: recommendationMaxAgeSeconds
    foundryAccountName: foundryAccountName
    foundryResourceGroupName: foundryResourceGroupName
    foundryProjectName: foundryProjectName
    azureOpenAIEndpoint: azureOpenAIEndpoint
    azureOpenAIDeployment: azureOpenAIDeployment
    agentEnabled: agentEnabled
    aiRankingShadowEnabled: aiRankingShadowEnabled
    aiRankingTodayEnabled: aiRankingTodayEnabled
    aiRankingWeekEnabled: aiRankingWeekEnabled
    aiRankingDiscoveryEnabled: aiRankingDiscoveryEnabled
    aiRankingLayeringEnabled: aiRankingLayeringEnabled
    aiRankingAdvisorEnabled: aiRankingAdvisorEnabled
    aiMonthlyBudgetUsd: aiMonthlyBudgetUsd
    apiImage: apiImage
    webImage: webImage
    databaseSecretUri: databaseSecretUri
    clerkIssuer: clerkIssuer
    clerkAudience: clerkAudience
    clerkAuthorizedParties: clerkAuthorizedParties
    clerkSecretKeySecretUri: clerkSecretKeySecretUri
    clerkWebhookSecretUri: clerkWebhookSecretUri
    internalServiceTokenSecretUri: internalServiceTokenSecretUri
    googleOAuthClientId: googleOAuthClientId
    googleOAuthClientSecretSecretUri: googleOAuthClientSecretSecretUri
    microsoftOAuthClientId: microsoftOAuthClientId
    microsoftOAuthClientSecretSecretUri: microsoftOAuthClientSecretSecretUri
    integrationTokenEncryptionKeySecretUri: integrationTokenEncryptionKeySecretUri
    postgresAdministratorPassword: postgresAdministratorPassword
    postgresAdministratorLogin: postgresAdministratorLogin
    postgresSkuName: postgresSkuName
    postgresTenantId: postgresTenantId
    postgresAzureServicesFirewallRuleName: postgresAzureServicesFirewallRuleName
    postgresExistingTags: postgresExistingTags
    apiMinReplicas: apiMinReplicas
    apiMaxReplicas: apiMaxReplicas
    webMinReplicas: webMinReplicas
    webMaxReplicas: webMaxReplicas
    commonTags: commonTags
    networkMode: networkMode
    productionApproved: productionApproved
  }
  dependsOn: [
    governance
  ]
}

output resourceGroupId string = resourceGroup.id
output commonTags object = commonTags
output actionGroupId string = governance.outputs.actionGroupId
output budgetName string = governance.outputs.budgetName
output selectedDeploymentMode string = deploymentMode
output apiIdentity object = platform.outputs.apiIdentity
output webIdentity object = platform.outputs.webIdentity
output migrationIdentity object = platform.outputs.migrationIdentity
output deploymentIdentity object = platform.outputs.deploymentIdentity
