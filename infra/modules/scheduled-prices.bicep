param location string
param name string
param environmentId string
param identityId string
param registryServer string
param image string
param environmentName string
@description('Nightly, in UTC.')
param cronExpression string = '17 7 * * *'
@description('Most searches one run may pay for.')
@minValue(1)
@maxValue(5000)
param searchesPerRun int = 500
@description('Most US dollars the searches may cost in a calendar month. Zero spends nothing.')
@minValue(0)
@maxValue(250)
param monthlyBudgetUsd int
@secure()
param applicationInsightsConnectionString string
@secure()
param databaseSecretUri string
@secure()
param searchCredentialsSecretUri string
param commonTags object

resource job 'Microsoft.App/jobs@2025-01-01' = {
  name: name
  location: location
  tags: commonTags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identityId}': {} }
  }
  properties: {
    environmentId: environmentId
    configuration: {
      triggerType: 'Schedule'
      replicaTimeout: 2700
      // The next night picks up whatever this one left.
      replicaRetryLimit: 0
      scheduleTriggerConfig: {
        cronExpression: cronExpression
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [{ server: registryServer, identity: identityId }]
      secrets: [
        { name: 'database-url', keyVaultUrl: databaseSecretUri, identity: identityId }
        { name: 'price-search-credentials', keyVaultUrl: searchCredentialsSecretUri, identity: identityId }
        { name: 'application-insights', value: applicationInsightsConnectionString }
      ]
    }
    template: {
      containers: [{
        name: 'prices'
        image: image
        command: ['.venv/bin/python']
        args: ['-m', 'scentiq_api.prices', 'refresh', '--limit', string(searchesPerRun), '--wait-minutes', '20']
        env: [
          { name: 'SCENTIQ_ENV', value: environmentName }
          { name: 'CORS_ORIGINS', value: 'https://localhost.invalid' }
          { name: 'DATABASE_URL', secretRef: 'database-url' }
          { name: 'PRICE_SEARCH_CREDENTIALS', secretRef: 'price-search-credentials' }
          { name: 'PRICE_MONTHLY_BUDGET_USD', value: string(monthlyBudgetUsd) }
          { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', secretRef: 'application-insights' }
        ]
        resources: { cpu: json('0.25'), memory: '0.5Gi' }
      }]
    }
  }
}

output name string = job.name
