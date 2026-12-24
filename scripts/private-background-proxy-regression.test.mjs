import test from 'node:test';
import assert from 'node:assert/strict';
import {
  proxyPrivateBackgroundUrl,
  proxyPrivateBackgroundSettings,
} from '../src/privateBackgroundProxy.js';

const SIGNED = 'https://fhaafhjelthfiitoaqpz.supabase.co/storage/v1/object/sign/uploads/home/day.jpg?token=secret';

test('private Supabase background URLs are routed through the configured same-origin API proxy', () => {
  const result = proxyPrivateBackgroundUrl(SIGNED, 'https://ourhome.example/api');
  assert.match(result, /^https:\/\/ourhome\.example\/api\/media-proxy\?url=/);
  assert.equal(new URL(result).searchParams.get('url'), SIGNED);
});

test('background and avatar settings are normalized without changing unrelated settings or external images', () => {
  const original = {
    bg_image_url: SIGNED,
    home_bg_day_image_url: SIGNED.replace('/day.jpg', '/day2.jpg'),
    home_bg_night_image_url: null,
    home_memo_bg_image_url: 'https://images.example/paper.jpg',
    whisper_bg_image_url: SIGNED.replace('/day.jpg', '/whisper.jpg'),
    my_avatar_url: SIGNED,
    partner_avatar_url: SIGNED.replace('/day.jpg', '/partner.jpg'),
    dark_mode: true,
  };
  const result = proxyPrivateBackgroundSettings(original, '/api');
  assert.notEqual(result, original);
  assert.match(result.bg_image_url, /^\/api\/media-proxy\?/);
  assert.equal(result.home_bg_night_image_url, null);
  assert.equal(result.home_memo_bg_image_url, original.home_memo_bg_image_url);
  assert.match(result.whisper_bg_image_url, /^\/api\/media-proxy\?/);
  assert.match(result.my_avatar_url, /^\/api\/media-proxy\?/);
  assert.match(result.partner_avatar_url, /^\/api\/media-proxy\?/);
  assert.equal(result.dark_mode, true);
  assert.equal(original.bg_image_url, SIGNED);
});

test('non-signed URLs and malformed values are preserved', () => {
  assert.equal(proxyPrivateBackgroundUrl('https://images.example/bg.jpg'), 'https://images.example/bg.jpg');
  assert.equal(proxyPrivateBackgroundUrl('https://fhaafhjelthfiitoaqpz.supabase.co/storage/v1/object/sign/other/bg.jpg?token=x'), 'https://fhaafhjelthfiitoaqpz.supabase.co/storage/v1/object/sign/other/bg.jpg?token=x');
  assert.equal(proxyPrivateBackgroundUrl(null), null);
  assert.equal(proxyPrivateBackgroundUrl('not a URL'), 'not a URL');
});
