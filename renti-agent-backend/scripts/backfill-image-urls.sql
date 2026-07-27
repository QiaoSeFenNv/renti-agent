-- 存量图片 URL 提质：链家/贝壳 ljcdn 去尺寸后缀取原图；安居客 ajkimg 提升为 800x600c
-- （与 ListingNormalizer.upgradeImageUrl 同规则，一次性回填历史数据）

-- listings.image
UPDATE listings
SET image = regexp_replace(image, '\.\d{2,4}x\d{2,4}\.(jpg|jpeg|png|webp)$', '')
WHERE image LIKE '%ljcdn.com/%' AND image ~ '\.\d{2,4}x\d{2,4}\.(jpg|jpeg|png|webp)$';

UPDATE listings
SET image = regexp_replace(image, '/\d{2,4}x\d{2,4}c?\.jpg', '/800x600c.jpg')
WHERE image LIKE '%ajkimg.com/%' AND image ~ '/\d{2,4}x\d{2,4}c?\.jpg';

-- listings.images (jsonb array)
UPDATE listings
SET images = (
  SELECT jsonb_agg(
    CASE
      WHEN el LIKE '%ljcdn.com/%' THEN regexp_replace(el, '\.\d{2,4}x\d{2,4}\.(jpg|jpeg|png|webp)$', '')
      WHEN el LIKE '%ajkimg.com/%' THEN regexp_replace(el, '/\d{2,4}x\d{2,4}c?\.jpg', '/800x600c.jpg')
      ELSE el
    END)
  FROM jsonb_array_elements_text(images) AS el)
WHERE jsonb_typeof(images) = 'array' AND jsonb_array_length(images) > 0
  AND images::text ~ '(ljcdn|ajkimg)\.com';

-- listing_candidates.payload->image
UPDATE listing_candidates
SET payload = jsonb_set(payload, '{image}', to_jsonb(
  CASE
    WHEN payload->>'image' LIKE '%ljcdn.com/%' THEN regexp_replace(payload->>'image', '\.\d{2,4}x\d{2,4}\.(jpg|jpeg|png|webp)$', '')
    WHEN payload->>'image' LIKE '%ajkimg.com/%' THEN regexp_replace(payload->>'image', '/\d{2,4}x\d{2,4}c?\.jpg', '/800x600c.jpg')
    ELSE payload->>'image'
  END))
WHERE payload->>'image' ~ '(ljcdn|ajkimg)\.com';

-- listing_candidates.payload->images (jsonb array)
UPDATE listing_candidates
SET payload = jsonb_set(payload, '{images}', (
  SELECT jsonb_agg(
    CASE
      WHEN el LIKE '%ljcdn.com/%' THEN regexp_replace(el, '\.\d{2,4}x\d{2,4}\.(jpg|jpeg|png|webp)$', '')
      WHEN el LIKE '%ajkimg.com/%' THEN regexp_replace(el, '/\d{2,4}x\d{2,4}c?\.jpg', '/800x600c.jpg')
      ELSE el
    END)
  FROM jsonb_array_elements_text(payload->'images') AS el))
WHERE jsonb_typeof(payload->'images') = 'array' AND jsonb_array_length(payload->'images') > 0
  AND (payload->'images')::text ~ '(ljcdn|ajkimg)\.com';
