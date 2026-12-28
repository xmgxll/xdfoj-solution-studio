// 演示题库：当「演示模式」开启时，/api/oj/* 用这些数据模拟 XDFOJ 接口返回。
// 方便在没有真实 API Token 的情况下体验「从 OJ 导入」的完整流程。

export const demoProblems = [
  {
    ojId: 'P1010',
    title: '还是 A+B',
    difficulty: 'CSP-J-',
    timeLimit: '1000 MS',
    memoryLimit: '256 MB',
    tags: ['高精度', '字符串', '模拟'],
    description:
      '<p>输入两个非负整数 <code>A</code> 和 <code>B</code>，计算并输出它们的和。本题中 <code>A</code> 和 <code>B</code> 的位数可能多达 1000 位，请使用高精度加法。</p>',
    input:
      '<p>输入一行，包含两个用空格隔开的非负整数 <code>A</code> 和 <code>B</code>（1 ≤ 位数 ≤ 1000，不含前导零）。</p>',
    output: '<p>输出一行，表示 <code>A + B</code> 的结果。</p>',
    samples: [
      { input: '999 1', output: '1000' },
      { input: '12345678901234567890 98765432109876543210', output: '111111111011111111100' }
    ],
    hint: '<p>最高位进位时不要忘记补 1；使用 string 读入，避免 long long 溢出。</p>',
    listName: 'CSP-J 冲刺第 3 讲'
  },
  {
    ojId: 'P1005',
    title: '移动机器人',
    difficulty: 'CSP-J-',
    timeLimit: '1000 MS',
    memoryLimit: '256 MB',
    tags: ['模拟', '前缀和', '差分'],
    description:
      '<p>数轴上有 <code>n</code> 个机器人，第 <code>i</code> 个机器人的初始位置为 <code>x_i</code>。接下来有 <code>m</code> 条指令，每条指令给出区间 <code>[l, r]</code> 与位移 <code>d</code>，表示把编号在 <code>[l, r]</code> 内的所有机器人向右移动 <code>d</code> 个单位。请输出所有指令结束后每个机器人的位置。</p>',
    input:
      '<p>第一行两个整数 <code>n, m</code>（1 ≤ n, m ≤ 10<sup>5</sup>）。第二行 <code>n</code> 个整数表示初始位置 <code>x_i</code>。接下来 <code>m</code> 行，每行三个整数 <code>l, r, d</code>。</p>',
    output: '<p>输出一行 <code>n</code> 个整数，表示最终位置。</p>',
    samples: [{ input: '3 2\n0 0 0\n1 2 3\n2 3 1', output: '3 4 1' }],
    hint: '<p>直接模拟每次修改区间是 O(nm) 的，考虑用差分数组把区间修改变成 O(1)。</p>',
    listName: 'CSP-J 冲刺第 3 讲'
  },
  {
    ojId: 'C2N02',
    title: '找筷子',
    difficulty: 'CSP-J-',
    timeLimit: '1000 MS',
    memoryLimit: '256 MB',
    tags: ['位运算', '哈希'],
    description:
      '<p>桌上有 <code>n</code> 根筷子，其中有且只有一根筷子落单了，其余筷子都成对出现。请找出那根落单筷子的长度。要求时间复杂度 O(n)，空间复杂度 O(1)。</p>',
    input: '<p>第一行一个整数 <code>n</code>（奇数），第二行 <code>n</code> 个整数表示每根筷子的长度。</p>',
    output: '<p>输出一个整数，表示落单筷子的长度。</p>',
    samples: [{ input: '5\n1 2 3 2 1', output: '3' }],
    hint: '<p>相同的两个数异或为 0，把所有数异或起来即可。</p>',
    listName: 'CSP-J 冲刺第 3 讲'
  },
  {
    ojId: 'P1017',
    title: '判断质数',
    difficulty: '语法入门',
    timeLimit: '1000 MS',
    memoryLimit: '256 MB',
    tags: ['枚举', '数学'],
    description: '<p>输入一个正整数 <code>n</code>，判断它是否为质数。若 n 是质数输出 <code>YES</code>，否则输出 <code>NO</code>。</p>',
    input: '<p>一行一个正整数 <code>n</code>（2 ≤ n ≤ 10<sup>9</sup>）。</p>',
    output: '<p>输出 <code>YES</code> 或 <code>NO</code>。</p>',
    samples: [
      { input: '7', output: 'YES' },
      { input: '9', output: 'NO' }
    ],
    hint: '<p>只需枚举到 √n，注意 i * i 可能溢出，建议写成 i ≤ n / i。</p>',
    listName: 'CSP-J 冲刺第 3 讲'
  },
  {
    ojId: 'P1014',
    title: '火星上的加法运算',
    difficulty: 'CSP-J',
    timeLimit: '1000 MS',
    memoryLimit: '256 MB',
    tags: ['字符串', '进制'],
    description: '<p>火星人使用 <code>k</code> 进制（2 ≤ k ≤ 36），输入两个 <code>k</code> 进制数，输出它们的和（仍用 <code>k</code> 进制表示，字母用大写 A–Z）。</p>',
    input: '<p>第一行一个整数 <code>k</code>，第二行两个用空格隔开的 <code>k</code> 进制正整数。</p>',
    output: '<p>输出一行，表示两个数之和（<code>k</code> 进制）。</p>',
    samples: [{ input: '2\n1011 1101', output: '11000' }],
    hint: '<p>转成十进制相加再转回 k 进制，注意用 long long。</p>',
    listName: 'CSP-J 冲刺第 3 讲'
  },
  {
    ojId: 'P1009',
    title: 'ISBN',
    difficulty: 'CSP-J-',
    timeLimit: '1000 MS',
    memoryLimit: '256 MB',
    tags: ['字符串', '模拟'],
    description:
      '<p>每个正式出版的图书都有一个 ISBN 号码，格式形如 <code>x-xxx-xxxxx-x</code>。其中最后一位是校验码。给定一个 ISBN 号码（不含分隔符），请计算并输出正确的校验码。</p>',
    input: '<p>一行一个长度为 10 的字符串，表示去掉分隔符后的 ISBN 号码，前 9 位为数字，最后一位可能是数字或 <code>X</code>。</p>',
    output: '<p>输出一行：若校验码正确输出 <code>Right</code>，否则输出正确的 ISBN 号码。</p>',
    samples: [{ input: '0201771451', output: 'Right' }],
    hint: '<p>校验码 = (Σ i × 第 i 位数字) mod 11，余数 10 时用 X 表示。</p>',
    listName: '语法入门 第 6 讲'
  }
]