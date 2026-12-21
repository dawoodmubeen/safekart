const { CloudWatchClient, PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');

const region = process.env.AWS_REGION || 'ap-south-1';
const cwClient = new CloudWatchClient({ region });

async function publishMetric(metricName, value = 1) {
  if (process.env.CLOUDWATCH_ENABLED !== 'true') {
    return;
  }
  try {
    const command = new PutMetricDataCommand({
      Namespace: 'Safekart/Ecommerce',
      MetricData: [
        {
          MetricName: metricName,
          Value: value,
          Unit: 'Count',
          Timestamp: new Date()
        }
      ]
    });
    await cwClient.send(command);
  } catch (err) {
    console.error(`CloudWatch metric (${metricName}) failed:`, err.message);
  }
}

module.exports = {
  publishMetric
};
