export default (hljs) => ({
  name: 'GDScript', aliases: ['gd', 'godot'],
  keywords: {
    keyword: 'and as assert await break breakpoint class class_name const continue elif else enum extends for func if in is match not or pass return self signal static super var void when while yield',
    literal: 'true false null PI TAU INF NAN',
    built_in: 'print push_error push_warning preload load range len str int float bool String Array Dictionary Vector2 Vector3 Node Node2D Node3D',
  },
  contains: [hljs.HASH_COMMENT_MODE, { className: 'string', begin: /"""/, end: /"""/ }, hljs.QUOTE_STRING_MODE, hljs.APOS_STRING_MODE, hljs.C_NUMBER_MODE,
    { className: 'meta', begin: /@\w+/ }, { className: 'title.function', begin: /(?<=func\s+)\w+/ }],
});
