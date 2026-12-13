param location string
param name string
param environmentId string
param identityId string
param registryServer string
param image string
param targetPort int
param externalIngress bool
@minValue(1)
param httpConcurrency int
@minValue(1)
param minReplicas int
@minValue(1)
param maxReplicas int
param cpu string
param memory string
param environmentVariables array
param commonTags object
@secure()
param applicationInsightsConnectionString string
@secure()
param databaseSecretUri string = ''

@description('''
Additional Key Vault-backed secrets. Each entry is
{ name: <container app secret name>, envVar: <environment variable>, keyVaultUrl: <secret URI> }.
An entry with an empty keyVaultUrl is skipped, so a deployment can omit a
secret without changing the template.
''')
param keyVaultSecrets array = []

var suppliedSecrets = filter(keyVaultSecrets, secret => !empty(secret.keyVaultUrl))
// Web checks should not render the landing page or call Clerk, the API or PostgreSQL.
var livePath = targetPort == 8000 ? '/health/live' : '/health.html'
var readyPath = targetPort == 8000 ? '/health/ready' : '/health.html'

var secrets = concat(
  [{ name: 'application-insights', value: applicationInsightsConnectionString }],
  empty(databaseSecretUri) ? [] : [{ name: 'database-url', keyVaultUrl: databaseSecretUri, identity: identityId }],
  map(suppliedSecrets, secret => {
    name: secret.name
    keyVaultUrl: secret.keyVaultUrl
    identity: identityId
  })
)

resource app 'Microsoft.App/containerApps@2025-01-01' = {
  name: name
  location: location
  tags: commonTags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identityId}': {} }
  }
  properties: {
    managedEnvironmentId: environmentId
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: externalIngress
        targetPort: targetPort
        transport: 'auto'
        allowInsecure: false
      }
      registries: [{ server: registryServer, identity: identityId }]
      secrets: secrets
    }
    template: {
      containers: [{
        name: name
        image: image
        env: concat(
          environmentVariables,
          [{ name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', secretRef: 'application-insights' }],
          empty(databaseSecretUri) ? [] : [{ name: 'DATABASE_URL', secretRef: 'database-url' }],
          map(suppliedSecrets, secret => {
            name: secret.envVar
            secretRef: secret.name
          })
        )
        resources: { cpu: json(cpu), memory: memory }
        probes: [
          {
            type: 'Startup'
            httpGet: { path: livePath, port: targetPort, scheme: 'HTTP' }
            periodSeconds: 3
            timeoutSeconds: 2
            failureThreshold: 30
          }
          {
            type: 'Liveness'
            httpGet: { path: livePath, port: targetPort, scheme: 'HTTP' }
            periodSeconds: 15
            timeoutSeconds: 3
            failureThreshold: 4
          }
          {
            type: 'Readiness'
            httpGet: { path: readyPath, port: targetPort, scheme: 'HTTP' }
            periodSeconds: 10
            timeoutSeconds: 5
            failureThreshold: 3
          }
        ]
      }]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
        rules: [
          {
            name: 'http-demand'
            http: {
              metadata: { concurrentRequests: string(httpConcurrency) }
            }
          }
        ]
      }
    }
  }
}

output fqdn string = app.properties.configuration.ingress.fqdn
output name string = app.name
