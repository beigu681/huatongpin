(function (root, factory) {
  var data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  else root.HUATONGPIN_DATA = data;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CATEGORIES = [
    { key: 'life', label: '生活小物' },
    { key: 'food', label: '美食' },
    { key: 'animal', label: '动物' },
    { key: 'nature', label: '自然想象' },
    { key: 'action', label: '动作现场' },
    { key: 'idiom', label: '成语' }
  ];

  var WORDS = [
    // 生活小物
    { id: 'l01', category: 'life', word: '雨伞', hint: '下雨天出门会带它', aliases: ['伞'] },
    { id: 'l02', category: 'life', word: '牙刷', hint: '早起睡前都要用', aliases: [] },
    { id: 'l03', category: 'life', word: '闹钟', hint: '时间一到就响', aliases: [] },
    { id: 'l04', category: 'life', word: '热水袋', hint: '冬天暖手暖被窝', aliases: ['暖水袋'] },
    { id: 'l05', category: 'life', word: '拖鞋', hint: '回家第一件事就是换它', aliases: [] },
    { id: 'l06', category: 'life', word: '钥匙', hint: '出门前一定要摸一摸', aliases: ['锁匙'] },
    { id: 'l07', category: 'life', word: '眼镜', hint: '看不清的时候戴上它', aliases: [] },
    { id: 'l08', category: 'life', word: '剪刀', hint: '剪东西的两片小刀', aliases: [] },
    { id: 'l09', category: 'life', word: '口罩', hint: '遮住口鼻再出门', aliases: [] },
    { id: 'l10', category: 'life', word: '电风扇', hint: '夏天对着它吹风', aliases: ['风扇'] },
    { id: 'l11', category: 'life', word: '吹风机', hint: '洗完头用它吹干', aliases: ['电吹风'] },
    { id: 'l12', category: 'life', word: '行李箱', hint: '出远门装东西的箱子', aliases: ['拉杆箱'] },
    { id: 'l13', category: 'life', word: '回形针', hint: '夹几张纸的小文具', aliases: ['曲别针'] },
    { id: 'l14', category: 'life', word: '订书机', hint: '把几张纸钉在一起', aliases: ['订书器'] },
    { id: 'l15', category: 'life', word: '耳机', hint: '戴上它听歌不打扰别人', aliases: ['耳麦'] },
    { id: 'l16', category: 'life', word: '保温杯', hint: '冬天让水一直热乎', aliases: [] },

    // 美食
    { id: 'f01', category: 'food', word: '西瓜', hint: '夏天切开红瓤黑籽', aliases: [] },
    { id: 'f02', category: 'food', word: '火锅', hint: '一群人围着冒热气的锅', aliases: [] },
    { id: 'f03', category: 'food', word: '冰淇淋', hint: '冰冰甜甜，化得很快', aliases: ['冰激凌', '雪糕'] },
    { id: 'f04', category: 'food', word: '蛋糕', hint: '过生日常常有它', aliases: [] },
    { id: 'f05', category: 'food', word: '汉堡', hint: '两片面包夹着肉和菜', aliases: [] },
    { id: 'f06', category: 'food', word: '菠萝', hint: '表皮扎手，头顶长草', aliases: ['凤梨'] },
    { id: 'f07', category: 'food', word: '爆米花', hint: '看电影时咔嚓咔嚓', aliases: [] },
    { id: 'f08', category: 'food', word: '饺子', hint: '过年包着馅儿的月牙', aliases: ['水饺'] },
    { id: 'f09', category: 'food', word: '棉花糖', hint: '软绵绵甜丝丝，像朵云', aliases: [] },
    { id: 'f10', category: 'food', word: '烤红薯', hint: '冬天街边热乎乎的甜薯', aliases: ['红薯', '烤地瓜'] },
    { id: 'f11', category: 'food', word: '糖葫芦', hint: '山楂串成串，外面裹糖衣', aliases: ['冰糖葫芦'] },
    { id: 'f12', category: 'food', word: '珍珠奶茶', hint: '吸一口有Q弹的小圆珠', aliases: ['奶茶'] },
    { id: 'f13', category: 'food', word: '月饼', hint: '中秋晚上配着月亮吃', aliases: [] },
    { id: 'f14', category: 'food', word: '粽子', hint: '端午用叶子包着糯米', aliases: [] },
    { id: 'f15', category: 'food', word: '煎蛋', hint: '锅里打个蛋，煎成太阳', aliases: ['荷包蛋'] },
    { id: 'f16', category: 'food', word: '方便面', hint: '热水一泡就能吃', aliases: ['泡面'] },

    // 动物
    { id: 'a01', category: 'animal', word: '熊猫', hint: '黑眼圈，爱吃竹子', aliases: ['大熊猫'] },
    { id: 'a02', category: 'animal', word: '长颈鹿', hint: '脖子特别长，吃树顶叶子', aliases: [] },
    { id: 'a03', category: 'animal', word: '企鹅', hint: '穿着燕尾服，走路摇摇摆摆', aliases: [] },
    { id: 'a04', category: 'animal', word: '兔子', hint: '长耳朵，三瓣嘴，爱吃萝卜', aliases: ['小兔'] },
    { id: 'a05', category: 'animal', word: '螃蟹', hint: '横着走，还举着两把钳子', aliases: [] },
    { id: 'a06', category: 'animal', word: '猫头鹰', hint: '夜里瞪大眼睛抓老鼠', aliases: [] },
    { id: 'a07', category: 'animal', word: '章鱼', hint: '一个脑袋八条腿', aliases: ['八爪鱼'] },
    { id: 'a08', category: 'animal', word: '蜗牛', hint: '背着小房子慢慢爬', aliases: [] },
    { id: 'a09', category: 'animal', word: '恐龙', hint: '很久很久以前的巨兽', aliases: [] },
    { id: 'a10', category: 'animal', word: '孔雀', hint: '一开心就开屏', aliases: [] },
    { id: 'a11', category: 'animal', word: '刺猬', hint: '一害怕就缩成小刺球', aliases: [] },
    { id: 'a12', category: 'animal', word: '大象', hint: '有长鼻子和大耳朵', aliases: [] },

    // 自然想象
    { id: 'n01', category: 'nature', word: '太阳', hint: '白天挂在天上发光', aliases: [] },
    { id: 'n02', category: 'nature', word: '月亮', hint: '晚上有时圆有时弯', aliases: [] },
    { id: 'n03', category: 'nature', word: '彩虹', hint: '雨停后天上七色的桥', aliases: [] },
    { id: 'n04', category: 'nature', word: '雪人', hint: '下雪天用雪堆出来的“人”', aliases: [] },
    { id: 'n05', category: 'nature', word: '火山', hint: '会喷出岩浆的山', aliases: [] },
    { id: 'n06', category: 'nature', word: '仙人掌', hint: '沙漠里浑身是刺的植物', aliases: [] },
    { id: 'n07', category: 'nature', word: '流星', hint: '夜空划过的一道亮光', aliases: ['流星雨'] },
    { id: 'n08', category: 'nature', word: '宇航员', hint: '穿航天服去太空的人', aliases: ['航天员'] },
    { id: 'n09', category: 'nature', word: '机器人', hint: '说话一顿一顿的铁家伙', aliases: [] },
    { id: 'n10', category: 'nature', word: '美人鱼', hint: '上半身是人，下半身是鱼尾', aliases: [] },
    { id: 'n11', category: 'nature', word: '龙卷风', hint: '旋转着接天连地的风', aliases: [] },
    { id: 'n12', category: 'nature', word: '城堡', hint: '童话里王子和公主住的地方', aliases: [] },

    // 动作现场
    { id: 'c01', category: 'action', word: '打喷嚏', hint: '鼻子一痒：“阿嚏！”', aliases: ['喷嚏'] },
    { id: 'c02', category: 'action', word: '跳绳', hint: '甩着绳子蹦蹦跳', aliases: [] },
    { id: 'c03', category: 'action', word: '刷牙', hint: '拿牙刷在嘴里上下刷', aliases: [] },
    { id: 'c04', category: 'action', word: '自拍', hint: '伸长手臂把自己拍进去', aliases: [] },
    { id: 'c05', category: 'action', word: '钓鱼', hint: '坐在水边等鱼上钩', aliases: [] },
    { id: 'c06', category: 'action', word: '吹蜡烛', hint: '生日许愿前要做的事', aliases: [] },
    { id: 'c07', category: 'action', word: '堆雪人', hint: '下雪天滚两个雪球叠起来', aliases: [] },
    { id: 'c08', category: 'action', word: '放风筝', hint: '拉着线让它在天上飞', aliases: [] },
    { id: 'c09', category: 'action', word: '赖床', hint: '闹钟响了还想再睡五分钟', aliases: [] },
    { id: 'c10', category: 'action', word: '抢红包', hint: '手机一响，手速要快', aliases: [] },
    { id: 'c11', category: 'action', word: '堵车', hint: '路上全是车，一动不动', aliases: [] },
    { id: 'c12', category: 'action', word: '排队', hint: '一个接一个站在后面等', aliases: [] },
    { id: 'c13', category: 'action', word: '看电影', hint: '捧着爆米花盯着大银幕', aliases: [] },
    { id: 'c14', category: 'action', word: '挤地铁', hint: '早晚高峰车厢里人贴人', aliases: [] },

    // 成语
    { id: 'i01', category: 'idiom', word: '画蛇添足', hint: '做了多余的事，反而不好', aliases: [] },
    { id: 'i02', category: 'idiom', word: '守株待兔', hint: '死守经验，傻等好运', aliases: [] },
    { id: 'i03', category: 'idiom', word: '井底之蛙', hint: '眼界很窄，却以为天只有那么大', aliases: [] },
    { id: 'i04', category: 'idiom', word: '对牛弹琴', hint: '对着听不懂的人讲大道理', aliases: [] },
    { id: 'i05', category: 'idiom', word: '自相矛盾', hint: '前后说法互相打架', aliases: [] },
    { id: 'i06', category: 'idiom', word: '狐假虎威', hint: '借着别人的势力吓唬人', aliases: [] },
    { id: 'i07', category: 'idiom', word: '掩耳盗铃', hint: '自己骗自己，还以为别人不知道', aliases: [] },
    { id: 'i08', category: 'idiom', word: '一箭双雕', hint: '一次行动达成两个目标', aliases: ['一石二鸟'] },
    { id: 'i09', category: 'idiom', word: '雪中送炭', hint: '别人最困难时送去及时帮助', aliases: [] },
    { id: 'i10', category: 'idiom', word: '火上浇油', hint: '不但不劝，反而让事情更糟', aliases: [] },
    { id: 'i11', category: 'idiom', word: '亡羊补牢', hint: '出了问题后及时补救', aliases: [] },
    { id: 'i12', category: 'idiom', word: '拔苗助长', hint: '太心急，反而把事情弄坏', aliases: ['揠苗助长'] }
  ];

  WORDS.forEach(function (w) { w.charCount = Array.from(w.word).length; });
  var categoryMap = {};
  CATEGORIES.forEach(function (c) { categoryMap[c.key] = c.label; });
  WORDS.forEach(function (w) { w.categoryLabel = categoryMap[w.category] || w.category; });

  return { CATEGORIES: CATEGORIES, WORDS: WORDS };
});
