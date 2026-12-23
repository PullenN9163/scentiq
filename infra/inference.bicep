// The Azure OpenAI account and model deployment behind Scentinel.
//
// An operator deploys this once, on its own (docs/runbooks/fragrance-advisor.md). The regular
// release only references the account and grants the API identity inference access to it, so a
// release can never create, resize or replace the model.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
param environmentName string = 'dev'
@minLength(2)
@maxLength(64)
param accountName string
@description('Name the API calls. Kept separate from the model, so a model can be replaced without an app release.')
param deploymentName string = 'scentinel'
param modelName string = 'gpt-5.4-mini'
param modelVersion string = '2026-03-17'
@description('Thousands of tokens per minute. Limits bursts; there is no charge for unused capacity.')
@minValue(1)
@maxValue(100)
param capacity int = 60

resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: accountName
  location: location
  kind: 'OpenAI'
  sku: {
    name: 'S0'
  }
  tags: {
    application: 'scentiq'
    environment: environmentName
    'cost-center': 'scentiq-development'
    'data-classification': 'nonproduction'
    'managed-by': 'bicep'
    owner: 'platform-owner'
  }
  properties: {
    customSubDomainName: accountName
    // Entra identities only: there are no account keys to leak or rotate.
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource deployment 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = {
  parent: account
  name: deploymentName
  sku: {
    // Prompts are processed in the United States, for 10% more than the worldwide pool.
    name: 'DataZoneStandard'
    capacity: capacity
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: modelName
      version: modelVersion
    }
    // Model changes are reviewed and tested first.
    versionUpgradeOption: 'NoAutoUpgrade'
  }
}

output accountName string = account.name
output endpoint string = account.properties.endpoint
output deploymentName string = deployment.name
