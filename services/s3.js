const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  HeadBucketCommand
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const region = process.env.AWS_REGION || 'ap-southeast-2';
const bucket = process.env.S3_BUCKET_NAME || '';

const s3Client = new S3Client({ region });

function isConfigured() {
  return Boolean(bucket && bucket !== 'your-safekart-s3-bucket');
}

function getPublicUrl(key) {
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
}

async function uploadBuffer(key, buffer, contentType, options = {}) {
  if (!isConfigured()) {
    throw new Error('S3_BUCKET_NAME is not configured.');
  }
  const params = {
    Bucket: bucket,
    Key: key,
    Body: buffer,
    ContentType: contentType
  };
  if (options.acl) {
    params.ACL = options.acl;
  }
  await s3Client.send(new PutObjectCommand(params));
  return {
    key,
    url: getPublicUrl(key)
  };
}

async function getObjectStream(key) {
  if (!isConfigured()) {
    throw new Error('S3_BUCKET_NAME is not configured.');
  }
  return s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
}

async function deleteObject(key) {
  if (!isConfigured() || !key) {
    return;
  }
  await s3Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

async function headObject(key) {
  if (!isConfigured()) {
    throw new Error('S3_BUCKET_NAME is not configured.');
  }
  return s3Client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
}

async function getPresignedUrl(key, expiresIn = 300) {
  if (!isConfigured() || !key) {
    return null;
  }
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key
  });
  return getSignedUrl(s3Client, command, { expiresIn });
}

async function checkReachability() {
  if (!isConfigured()) {
    return { configured: false, reachable: false, message: 'S3_BUCKET_NAME not set' };
  }
  try {
    await s3Client.send(new HeadBucketCommand({ Bucket: bucket }));
    return { configured: true, reachable: true, bucket, region };
  } catch (err) {
    return { configured: true, reachable: false, bucket, region, message: err.message };
  }
}

module.exports = {
  uploadBuffer,
  getObjectStream,
  deleteObject,
  headObject,
  getPresignedUrl,
  getPublicUrl,
  checkReachability,
  isConfigured
};
