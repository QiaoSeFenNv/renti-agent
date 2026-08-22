'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  dedupeListingImageUrls,
  isListingImageUrl,
  upgradeImageUrl,
  providerImageFilter,
  ziroomPageUrl,
  boundedDelayMs,
  accessRestrictionReason,
} = require('./crawler_common.cjs')

test('deduplicates image size variants by source image and keeps the largest', () => {
  const room = 'https://imgpro.ziroom.com/room.jpg_C_800_600_Q90.jpg_C_800_600_Q90.webp'
  const roomThumb = 'https://imgpro.ziroom.com/room.jpg_C_380_285_Q80.jpg_C_380_285_Q80.webp'
  const other = 'https://imgpro.ziroom.com/other.jpg_C_800_600_Q90.jpg_C_800_600_Q90.webp'

  assert.deepEqual(dedupeListingImageUrls([roomThumb, room, other]), [room, other])
})

test('rejects brand logos, tag icons and avatars across every source', () => {
  // 贝壳/链家：房源图都在 ke-image.ljcdn.com；同名路径的 image1.ljcdn.com 是 ~2KB 标签图标
  assert.equal(isListingImageUrl('beike', 'https://image1.ljcdn.com/rent-front-image/tag.png'), false)
  assert.equal(
    isListingImageUrl('beike', 'https://ke-image.ljcdn.com/lease-image/house/abc.jpg'),
    true,
  )
  // 链家自营房源的封面走 /rent-front-image/，同样是实拍
  assert.equal(
    isListingImageUrl('lianjia', 'https://ke-image.ljcdn.com/rent-front-image/23f6f5a7.png'),
    true,
  )
  // 魔方：/brand/ 是品牌 logo，/store/ 才是门店与房型实拍
  assert.equal(isListingImageUrl('mofang', 'https://renter-file.52mf.com/brand/1784623786756.png'), false)
  assert.equal(isListingImageUrl('mofang', 'https://renter-file.52mf.com/store/1743060646074.png'), true)
  assert.equal(isListingImageUrl('mofang', 'https://imgs.52mf.com.cn/dianti.png'), false)
  // 冠寓：s1.longfor.com 是站点素材
  assert.equal(isListingImageUrl('guanyu', 'https://s1.longfor.com/image/10bf492b.png'), false)
  assert.equal(isListingImageUrl('guanyu', 'https://goyoo-assets.longfor.com/prod/CMS/kizm.jpg'), true)
  // Wellcee：qnimg1 是头像，hsp 是文章图，房源相册在 hp
  assert.equal(isListingImageUrl('wellcee', 'https://qnimg1.wellcee.com/o_1ept4e058ves.jpg'), false)
  assert.equal(isListingImageUrl('wellcee', 'https://hp.wellcee.com/20260719/ddd6b06f.jpg'), true)
  // 未登记渠道一律不认
  assert.equal(isListingImageUrl('unknown', 'https://example.com/room.jpg'), false)
})

test('keeps Ziroom property photos and VR frames, removes interface assets', () => {
  const room = 'https://imgpro.ziroom.com/room.jpg_C_800_600_Q90.jpg_C_800_600_Q90.webp'
  const vrRoom = 'https://vr.ziroom.com/vr/123/realsee_edit/media_files/room.jpg?imageMogr2/thumbnail/1024x'

  assert.equal(isListingImageUrl('ziroom', room), true)
  assert.equal(isListingImageUrl('ziroom', vrRoom), true)
  // 无尺寸标记的裸图不是相册衍生图
  assert.equal(isListingImageUrl('ziroom', 'https://imgpro.ziroom.com/logo.png'), false)
  assert.equal(isListingImageUrl('ziroom', 'https://webimg.ziroom.com/8784bda4.png'), false)
})

test('upgrades CDN renditions to the original image', () => {
  assert.equal(
    upgradeImageUrl('https://ke-image.ljcdn.com/lease-image/house/abc.jpg.280x210.jpg'),
    'https://ke-image.ljcdn.com/lease-image/house/abc.jpg.780x439.jpg',
  )
  assert.equal(
    upgradeImageUrl('https://renter-file.52mf.com/store/1743060646074.png_q50'),
    'https://renter-file.52mf.com/store/1743060646074.png',
  )
  // 冠寓原图 4-6MB，补上 OSS 缩放档；已带处理参数的原样保留
  assert.equal(
    upgradeImageUrl('https://goyoo-assets.longfor.com/prod/common/RiZ.jpg'),
    'https://goyoo-assets.longfor.com/prod/common/RiZ.jpg?x-oss-process=image/resize,s_1080/interlace,1/format,jpg',
  )
  assert.equal(
    upgradeImageUrl('https://goyoo-assets.longfor.com/prod/common/RiZ.jpg?x-oss-process=image/resize,s_570'),
    'https://goyoo-assets.longfor.com/prod/common/RiZ.jpg?x-oss-process=image/resize,s_570',
  )
})

test('providerImageFilter upgrades, dedupes, filters and caps to the relay quota', () => {
  const cover = 'https://renter-file.52mf.com/store/cover.png'
  assert.deepEqual(
    providerImageFilter('mofang', [
      cover + '_q50',
      cover,
      'https://renter-file.52mf.com/brand/logo.png',
      'https://renter-file.52mf.com/store/second.png',
      'https://renter-file.52mf.com/store/third.png',
    ]),
    [cover, 'https://renter-file.52mf.com/store/second.png'],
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
