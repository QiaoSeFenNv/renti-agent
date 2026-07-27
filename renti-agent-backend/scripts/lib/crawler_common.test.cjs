'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  dedupeListingImageUrls,
  filterZiroomPropertyImageUrls,
  mergeZiroomPropertyImageUrls,
  ziroomPageUrl,
  boundedDelayMs,
  accessRestrictionReason,
} = require('./crawler_common.cjs')

test('deduplicates Fang image sizes by source image and keeps the largest variant', () => {
  const base =
    'https://cdnsfb.soufunimg.com/viewimage/sfb/houseverfiy/2026_6/25/M16/2/' +
    'f91c92ec-13b1-45a0-98a8-b5c9a18f6d06/'
  const thumbnail = base + '120x78c.jpg?t=1'
  const large = base + '1000x637c.jpg?t=1'
  const other = base.replace('f91c92ec-13b1-45a0-98a8-b5c9a18f6d06', '348be5c0-0779-4027-ab8e-245745ebff39') +
    '1000x637c.jpg?t=1'
  const newsCmsImage = 'https://newsimgw.soufunimg.com/cms/20260722/2079770724595273728.jpg'

  assert.deepEqual(
    dedupeListingImageUrls([thumbnail, large, other, large + '&from=gallery', newsCmsImage]),
    [large, other],
  )
})

test('keeps Ziroom property photos and removes branding and interface assets', () => {
  const logo = 'https://webimg.ziroom.com/8784bda4-3d5a-4f8b-9cee-bddd37f613c5.png'
  const room = 'https://imgpro.ziroom.com/room.jpg_C_800_600_Q90.jpg_C_800_600_Q90.webp'
  const vrRoom = 'https://vr.ziroom.com/vr/123/realsee_edit/media_files/room.jpg?imageMogr2/thumbnail/1024x'

  assert.deepEqual(
    filterZiroomPropertyImageUrls?.([
      logo,
      room,
      'https://static8.ziroom.com/phoenix/pc/images/2019/vr.gif',
      vrRoom,
    ]),
    [room, vrRoom],
  )
})

test('keeps the Ziroom list cover first and replaces its thumbnail with the large gallery variant', () => {
  const coverThumbnail = 'https://imgpro.ziroom.com/cover.jpeg_C_380_285_Q80.jpeg_C_380_285_Q80.webp'
  const coverLarge = 'https://imgpro.ziroom.com/cover.jpeg_C_800_600_Q90.jpeg_C_800_600_Q90.webp'
  const floorPlan = 'https://imgpro.ziroom.com/floor.png_C_800_600_Q90.png_C_800_600_Q90.webp'

  assert.deepEqual(
    filterZiroomPropertyImageUrls?.([coverThumbnail, floorPlan, coverLarge]),
    [coverLarge, floorPlan],
  )
})

test('uses the second Ziroom gallery image as cover when the list page has no image', () => {
  const floorPlan = 'https://imgpro.ziroom.com/floor.png_C_800_600_Q90.png_C_800_600_Q90.webp'
  const room = 'https://imgpro.ziroom.com/room.jpeg_C_800_600_Q90.jpeg_C_800_600_Q90.webp'

  assert.deepEqual(
    mergeZiroomPropertyImageUrls?.([], [floorPlan, room]),
    [room, floorPlan],
  )
})

test('builds Ziroom pagination without duplicating the z path segment', () => {
  assert.equal(ziroomPageUrl?.('https://sh.ziroom.com/z/', 1), 'https://sh.ziroom.com/z/')
  assert.equal(ziroomPageUrl?.('https://sh.ziroom.com/z/', 2), 'https://sh.ziroom.com/z/p2/')
})

test('clamps crawler delays to conservative bounds', () => {
  assert.equal(boundedDelayMs?.(500, 8000, 3000, 30000), 3000)
  assert.equal(boundedDelayMs?.(12000, 8000, 3000, 30000), 12000)
  assert.equal(boundedDelayMs?.(60000, 8000, 3000, 30000), 30000)
  assert.equal(boundedDelayMs?.('bad', 8000, 3000, 30000), 8000)
})

test('detects access restriction pages and ignores normal listing pages', () => {
  assert.equal(accessRestrictionReason?.({ title: '登录', bodyText: '请登录后继续访问' }), 'login')
  assert.equal(accessRestrictionReason?.({ title: '安全验证', bodyText: '请完成验证码' }), 'captcha')
  assert.equal(accessRestrictionReason?.({ title: '访问异常', bodyText: '请求过于频繁，请稍后再试' }), 'rate_limited')
  assert.equal(accessRestrictionReason?.({ title: '上海租房', bodyText: '浦东两居室 6500 元/月' }), '')
  assert.equal(accessRestrictionReason?.({ title: '上海租房', bodyText: '登录\n注册\n浦东两居室 6500 元/月' }), '')
})
