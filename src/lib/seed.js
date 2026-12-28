// 首次进入时自动载入的示例题库：真实可用的题面快照 + 多解法 + C++/Python 代码
// 可随时在「题库 → 更多 → 删除」或设置里清空，不影响功能。

const T = (s) => new Date(s).toISOString()

const cppAdd = `#include <bits/stdc++.h>
using namespace std;

int main() {
    string a, b, ans;
    cin >> a >> b;
    int i = a.size() - 1, j = b.size() - 1, carry = 0;
    while (i >= 0 || j >= 0 || carry) {
        int s = carry;
        if (i >= 0) s += a[i--] - '0';
        if (j >= 0) s += b[j--] - '0';
        ans += char('0' + s % 10);
        carry = s / 10;
    }
    reverse(ans.begin(), ans.end());
    cout << ans << '\\n';
    return 0;
}`

const pyAdd = `a, b = input().split()
i, j, carry = len(a) - 1, len(b) - 1, 0
res = []
while i >= 0 or j >= 0 or carry:
    s = carry
    if i >= 0:
        s += int(a[i]); i -= 1
    if j >= 0:
        s += int(b[j]); j -= 1
    res.append(str(s % 10))
    carry = s // 10
print(''.join(reversed(res)))`

export const seedData = [
  {
    id: 'seed-p1010', ojId: 'P1010', ojUrl: 'https://code.xdf.cn/oj/problem/P1010',
    title: '还是 A+B', difficulty: 'CSP-J-', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['高精度', '字符串', '模拟'], listName: 'CSP-J 冲刺第 3 讲',
    description: '输入两个非负整数 A 和 B，计算并输出它们的和。本题中 A 和 B 的位数可能多达 1000 位，请使用高精度加法。',
    inputDesc: '输入一行，包含两个用空格隔开的非负整数 A 和 B（1 ≤ 位数 ≤ 1000，不含前导零）。',
    outputDesc: '输出一行，表示 A + B 的结果。',
    samples: [
      { input: '999 1', output: '1000' },
      { input: '12345678901234567890 98765432109876543210', output: '111111111011111111100' }
    ],
    hint: '最高位进位时不要忘记补 1；使用 string 读入，避免 long long 溢出。',
    snapshotAt: T('2026-12-27T12:10:00+08:00'),
    createdAt: T('2026-12-20T09:00:00+08:00'),
    updatedAt: T('2026-12-27T18:20:00+08:00'),
    solutions: [
      {
        id: 'sol-p1010-1', title: '解法 1 · 字符串逐位相加', tags: ['高精度', '字符串'],
        ideaMd: '### 思路\n\n把两个数分别存成字符串，**从低位向高位**逐位相加：\n\n- 用两个指针 `i`、`j` 分别指向两个字符串的末尾；\n- 每一位求和后取个位作为当前位答案，十位作为进位 `carry`；\n- 字符串遍历完后，若 `carry` 仍为 1，需要在答案最前面补 `1`。\n\n> 时间复杂度 $O(\\max(|A|, |B|))$，空间复杂度 $O(\\max(|A|, |B|))$（存放答案字符串）。',
        timeComplexity: 'O(max(|A|, |B|))', spaceComplexity: 'O(max(|A|, |B|))',
        codes: [
          { id: 'code-p1010-1a', lang: 'cpp', code: cppAdd },
          { id: 'code-p1010-1b', lang: 'python', code: pyAdd }
        ],
        notes: '字符串遍历完后不要忘记检查 carry；输出结果前记得 reverse。',
        includeNotesInPdf: false
      },
      {
        id: 'sol-p1010-2', title: '做法二：按位拆分，模拟竖式进位', tags: ['高精度', '字符串', '模拟'],
        ideaMd: '### 思路\n\n把两个数分别存成字符串，**从低位向高位**逐位相加。\n\n设当前位之和为 $s = a_i + b_i + carry$：\n\n- 若 $s \\ge 10$，则 $s \\leftarrow s - 10$，进位 $carry = 1$\n- 否则 $carry = 0$\n\n最高位仍有进位时，在答案最前面补 `1`。',
        timeComplexity: 'O(max(|A|, |B|))', spaceComplexity: 'O(1)',
        codes: [
          { id: 'code-p1010-2a', lang: 'cpp', code: cppAdd },
          { id: 'code-p1010-2b', lang: 'python', code: pyAdd }
        ],
        notes: "最后一位加完后若 carry 仍为 1，记得在答案最前面补 '1'；答案用字符串逆序输出，不要输出前导零。",
        includeNotesInPdf: true
      }
    ]
  },
  {
    id: 'seed-p1005', ojId: 'P1005', ojUrl: 'https://code.xdf.cn/oj/problem/P1005',
    title: '移动机器人', difficulty: 'CSP-J-', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['模拟', '前缀和', '差分'], listName: 'CSP-J 冲刺第 3 讲',
    description: '数轴上有 n 个机器人，第 i 个机器人的初始位置为 x_i。接下来有 m 条指令，每条指令给出区间 [l, r] 与位移 d，表示把编号在 [l, r] 内的所有机器人向右移动 d 个单位。请输出所有指令结束后每个机器人的位置。',
    inputDesc: '第一行两个整数 n, m（1 ≤ n, m ≤ 10^5）。第二行 n 个整数表示初始位置 x_i。接下来 m 行，每行三个整数 l, r, d。',
    outputDesc: '输出一行 n 个整数，表示最终位置。',
    samples: [{ input: '3 2\n0 0 0\n1 2 3\n2 3 1', output: '3 4 1' }],
    hint: '直接模拟每次修改区间是 O(nm) 的，考虑用差分数组把区间修改变成 O(1)。',
    snapshotAt: T('2026-12-26T09:40:00+08:00'),
    createdAt: T('2026-12-18T10:00:00+08:00'),
    updatedAt: T('2026-12-26T10:05:00+08:00'),
    solutions: [
      {
        id: 'sol-p1005-1', title: '解法 1 · 模拟 + 差分数组', tags: ['模拟', '差分'],
        ideaMd: '### 思路\n\n每次把区间 `[l, r]` 内的所有数加上 `d`。如果逐个修改，总复杂度是 $O(nm)$。\n\n用差分数组 `diff`：区间加 `d` 等价于 `diff[l] += d`、`diff[r + 1] -= d`。所有操作结束后做一遍前缀和，就得到每个机器人累计的位移量，再加回初始位置即可。',
        timeComplexity: 'O(n + m)', spaceComplexity: 'O(n)',
        codes: [{
          id: 'code-p1005-1', lang: 'cpp', code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m; cin >> n >> m;
    vector<long long> x(n + 1), diff(n + 3, 0);
    for (int i = 1; i <= n; i++) cin >> x[i];
    while (m--) {
        int l, r; long long d;
        cin >> l >> r >> d;
        diff[l] += d;
        diff[r + 1] -= d;
    }
    long long cur = 0;
    for (int i = 1; i <= n; i++) {
        cur += diff[i];
        cout << x[i] + cur << (i == n ? '\\n' : ' ');
    }
    return 0;
}` }],
        notes: '差分数组要开 n + 2 大小，防止 r = n 时 r + 1 越界。',
        includeNotesInPdf: true
      },
      {
        id: 'sol-p1005-2', title: '解法 2 · 前缀和还原修改量', tags: ['前缀和'],
        ideaMd: '### 思路\n\n换一个角度理解：把所有修改量看成数组 `add`，最终每个位置的修改量就是前缀和。\n\n记录每个位置开始、结束的修改，最后求前缀和得到每个机器人的总位移。实质上与差分数组相同，只是写成了「先打标记、再求前缀和」的形式。',
        timeComplexity: 'O(n + m)', spaceComplexity: 'O(n)',
        codes: [{
          id: 'code-p1005-2', lang: 'python', code: `import sys
input = sys.stdin.readline

n, m = map(int, input().split())
x = list(map(int, input().split()))
add = [0] * (n + 2)
for _ in range(m):
    l, r, d = map(int, input().split())
    add[l - 1] += d
    add[r] -= d

cur = 0
ans = []
for i in range(n):
    cur += add[i]
    ans.append(str(x[i] + cur))
print(' '.join(ans))` }],
        notes: '',
        includeNotesInPdf: false
      }
    ]
  },
  {
    id: 'seed-c2n02', ojId: 'C2N02', ojUrl: 'https://code.xdf.cn/oj/problem/C2N02',
    title: '找筷子', difficulty: 'CSP-J-', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['位运算', '哈希'], listName: 'CSP-J 冲刺第 3 讲',
    description: '桌上有 n 根筷子，其中有且只有一根筷子落单了，其余筷子都成对出现。请找出那根落单筷子的长度。要求时间复杂度 O(n)，空间复杂度 O(1)。',
    inputDesc: '第一行一个整数 n（奇数），第二行 n 个整数表示每根筷子的长度。',
    outputDesc: '输出一个整数，表示落单筷子的长度。',
    samples: [{ input: '5\n1 2 3 2 1', output: '3' }],
    hint: '相同的两个数异或为 0，把所有数异或起来即可。',
    snapshotAt: T('2026-12-24T16:30:00+08:00'),
    createdAt: T('2026-12-19T14:00:00+08:00'),
    updatedAt: T('2026-12-24T20:02:00+08:00'),
    solutions: [
      {
        id: 'sol-c2n02-1', title: '解法 1 · 异或性质', tags: ['位运算'],
        ideaMd: '### 思路\n\n异或运算满足交换律和结合律，并且 $x \\oplus x = 0$、$x \\oplus 0 = x$。\n\n把所有筷子的长度全部异或起来，成对的筷子会两两抵消为 0，最后剩下的就是落单筷子的长度。',
        timeComplexity: 'O(n)', spaceComplexity: 'O(1)',
        codes: [{
          id: 'code-c2n02-1', lang: 'cpp', code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, x, ans = 0;
    cin >> n;
    while (n--) {
        cin >> x;
        ans ^= x;
    }
    cout << ans << '\\n';
    return 0;
}` }],
        notes: '',
        includeNotesInPdf: false
      }
    ]
  },
  {
    id: 'seed-p1017', ojId: 'P1017', ojUrl: 'https://code.xdf.cn/oj/problem/P1017',
    title: '判断质数', difficulty: '语法入门', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['枚举', '数学'], listName: 'CSP-J 冲刺第 3 讲',
    description: '输入一个正整数 n，判断它是否为质数。若 n 是质数输出 YES，否则输出 NO。',
    inputDesc: '一行一个正整数 n（2 ≤ n ≤ 10^9）。',
    outputDesc: '输出 YES 或 NO。',
    samples: [{ input: '7', output: 'YES' }, { input: '9', output: 'NO' }],
    hint: '只需枚举到 √n，注意 i * i 可能溢出，建议写成 i ≤ n / i。',
    snapshotAt: T('2026-12-22T10:12:00+08:00'),
    createdAt: T('2026-12-17T08:30:00+08:00'),
    updatedAt: T('2026-12-22T16:40:00+08:00'),
    solutions: [
      {
        id: 'sol-p1017-1', title: '解法 1 · 试除法（平方根优化）', tags: ['枚举', '数学'],
        ideaMd: '### 思路\n\n若 $n$ 不是质数，则它一定有一个不超过 $\\sqrt{n}$ 的因子。\n\n从 2 枚举到 $\\lfloor\\sqrt{n}\\rfloor$，如果能整除就说明不是质数。为了避免 `i * i` 溢出，循环条件写成 `i <= n / i`。',
        timeComplexity: 'O(√n)', spaceComplexity: 'O(1)',
        codes: [{
          id: 'code-p1017-1', lang: 'cpp', code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    long long n;
    cin >> n;
    bool ok = n >= 2;
    for (long long i = 2; i <= n / i; i++) {
        if (n % i == 0) { ok = false; break; }
    }
    cout << (ok ? "YES" : "NO") << '\\n';
    return 0;
}` }],
        notes: 'n = 1 不是质数；枚举到平方根即可，不需要枚举到 n - 1。',
        includeNotesInPdf: true
      }
    ]
  },
  {
    id: 'seed-p1014', ojId: 'P1014', ojUrl: 'https://code.xdf.cn/oj/problem/P1014',
    title: '火星上的加法运算', difficulty: 'CSP-J', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['字符串', '进制'], listName: 'CSP-J 冲刺第 3 讲',
    description: '火星人使用 k 进制（2 ≤ k ≤ 36），输入两个 k 进制数，输出它们的和（仍用 k 进制表示，字母用大写 A–Z）。',
    inputDesc: '第一行一个整数 k，第二行两个用空格隔开的 k 进制正整数。',
    outputDesc: '输出一行，表示两个数之和（k 进制）。',
    samples: [{ input: '2\n1011 1101', output: '11000' }],
    hint: '转成十进制相加再转回 k 进制，注意用 long long。',
    snapshotAt: T('2026-12-20T14:05:00+08:00'),
    createdAt: T('2026-12-16T09:00:00+08:00'),
    updatedAt: T('2026-12-28T08:30:00+08:00'),
    solutions: [
      {
        id: 'sol-p1014-1', title: '解法 1 · 转十进制再转回 k 进制', tags: ['进制'],
        ideaMd: '### 思路\n\n先把两个 $k$ 进制数按权展开转成十进制，相加后再用**短除法**转回 $k$ 进制。\n\n字母 `A`–`Z` 分别表示 10–35，转换时注意大小写统一。',
        timeComplexity: 'O(len)', spaceComplexity: 'O(len)',
        codes: [{
          id: 'code-p1014-1', lang: 'cpp', code: `#include <bits/stdc++.h>
using namespace std;

long long toDec(const string& s, int k) {
    long long v = 0;
    for (char c : s) {
        int d = isdigit(c) ? c - '0' : toupper(c) - 'A' + 10;
        v = v * k + d;
    }
    return v;
}

string fromDec(long long v, int k) {
    if (v == 0) return "0";
    string s;
    while (v > 0) {
        int d = v % k;
        s += d < 10 ? char('0' + d) : char('A' + d - 10);
        v /= k;
    }
    reverse(s.begin(), s.end());
    return s;
}

int main() {
    int k; string a, b;
    cin >> k >> a >> b;
    cout << fromDec(toDec(a, k) + toDec(b, k), k) << '\\n';
    return 0;
}` }],
        notes: '',
        includeNotesInPdf: false
      },
      {
        id: 'sol-p1014-2', title: '解法 2 · 逐位相加（模拟竖式）', tags: ['进制', '高精度'],
        ideaMd: '### 思路\n\n不转成十进制，直接按照 $k$ 进制**从低位向高位**相加：当前位之和 $s = a_i + b_i + carry$，当前位写 $s \\bmod k$，新的进位为 $\\lfloor s / k \\rfloor$。',
        timeComplexity: 'O(max(|A|, |B|))', spaceComplexity: 'O(max(|A|, |B|))',
        codes: [{
          id: 'code-p1014-2', lang: 'python', code: `k = int(input())
a, b = input().split()
digit = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

i, j, carry, res = len(a) - 1, len(b) - 1, 0, []
while i >= 0 or j >= 0 or carry:
    s = carry
    if i >= 0:
        s += digit.index(a[i]); i -= 1
    if j >= 0:
        s += digit.index(b[j]); j -= 1
    res.append(digit[s % k])
    carry = s // k
print(''.join(reversed(res)))` }],
        notes: '',
        includeNotesInPdf: false
      }
    ]
  },
  {
    id: 'seed-c1n05', ojId: 'C1N05', ojUrl: 'https://code.xdf.cn/oj/problem/C1N05',
    title: '第一个被 7 整除的数', difficulty: '语法入门', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['循环', '枚举'], listName: '语法入门 第 3 讲',
    description: '输入一个正整数 n，请输出不小于 n 的第一个能被 7 整除的数。',
    inputDesc: '一行一个正整数 n（1 ≤ n ≤ 10000）。',
    outputDesc: '输出一个整数，表示答案。',
    samples: [{ input: '10', output: '14' }],
    hint: '从 n 开始逐个判断，也可以直接计算 (n + 6) / 7 * 7。',
    snapshotAt: T('2026-12-18T09:00:00+08:00'),
    createdAt: T('2026-12-18T08:00:00+08:00'),
    updatedAt: T('2026-12-18T10:05:00+08:00'),
    solutions: []
  },
  {
    id: 'seed-p1009', ojId: 'P1009', ojUrl: 'https://code.xdf.cn/oj/problem/P1009',
    title: 'ISBN', difficulty: 'CSP-J-', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['字符串', '模拟'], listName: '语法入门 第 6 讲',
    description: '每个正式出版的图书都有一个 ISBN 号码，格式形如 x-xxx-xxxxx-x。其中最后一位是校验码。给定一个 ISBN 号码（不含分隔符），请计算并输出正确的校验码。',
    inputDesc: '一行一个长度为 10 的字符串，表示去掉分隔符后的 ISBN 号码，前 9 位为数字，最后一位可能是数字或 X。',
    outputDesc: '输出一行：若校验码正确输出 Right，否则输出正确的 ISBN 号码。',
    samples: [{ input: '0201771451', output: 'Right' }],
    hint: '校验码 = (Σ i × 第 i 位数字) mod 11，余数 10 时用 X 表示。',
    snapshotAt: T('2026-12-15T11:20:00+08:00'),
    createdAt: T('2026-12-14T10:00:00+08:00'),
    updatedAt: T('2026-12-15T21:10:00+08:00'),
    solutions: [
      {
        id: 'sol-p1009-1', title: '解法 1 · 按位加权求和', tags: ['字符串', '模拟'],
        ideaMd: '### 思路\n\n从前 9 位数字求出加权和：$S = \\sum_{i=1}^{9} i \\times d_i$，校验码为 $S \\bmod 11$（结果是 10 时写作 `X`）。\n\n把算出的校验码与原串最后一位比较，相同输出 `Right`，否则输出替换最后一位后的 ISBN。',
        timeComplexity: 'O(1)', spaceComplexity: 'O(1)',
        codes: [{
          id: 'code-p1009-1', lang: 'cpp', code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    string s;
    cin >> s;
    int sum = 0;
    for (int i = 0; i < 9; i++) sum += (i + 1) * (s[i] - '0');
    int c = sum % 11;
    char check = c == 10 ? 'X' : char('0' + c);
    if (s[9] == check) {
        cout << "Right" << '\\n';
    } else {
        s[9] = check;
        cout << s << '\\n';
    }
    return 0;
}` }],
        notes: '',
        includeNotesInPdf: false
      }
    ]
  },
  {
    id: 'seed-c1n13', ojId: 'C1N13', ojUrl: 'https://code.xdf.cn/oj/problem/C1N13',
    title: '鸡兔同笼', difficulty: '语法入门', timeLimit: '1000 MS', memoryLimit: '256 MB',
    tags: ['枚举', '数学'], listName: '语法入门 第 3 讲',
    description: '笼子里有若干只鸡和兔，从上面数有 h 个头，从下面数有 f 只脚。请输出鸡和兔各有多少只。',
    inputDesc: '一行两个整数 h、f（1 ≤ h ≤ 1000，1 ≤ f ≤ 4000）。',
    outputDesc: '输出两个整数，分别表示鸡和兔的数量（先鸡后兔）。',
    samples: [{ input: '10 28', output: '6 4' }],
    hint: '枚举鸡的数量 i，兔的数量就是 h - i，检查脚数是否等于 f。',
    snapshotAt: T('2026-12-14T15:00:00+08:00'),
    createdAt: T('2026-12-14T14:00:00+08:00'),
    updatedAt: T('2026-12-14T15:30:00+08:00'),
    solutions: [
      {
        id: 'sol-c1n13-1', title: '解法 1 · 枚举鸡的数量', tags: ['枚举'],
        ideaMd: '### 思路\n\n枚举鸡的数量 `c`（从 0 到 `h`），那么兔的数量就是 `h - c`。\n\n只要满足 `2 * c + 4 * (h - c) == f`，就找到了答案。',
        timeComplexity: 'O(h)', spaceComplexity: 'O(1)',
        codes: [{
          id: 'code-c1n13-1', lang: 'cpp', code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    int h, f;
    cin >> h >> f;
    for (int c = 0; c <= h; c++) {
        int r = h - c;
        if (2 * c + 4 * r == f) {
            cout << c << ' ' << r << '\\n';
            return 0;
        }
    }
    return 0;
}` }],
        notes: '',
        includeNotesInPdf: false
      }
    ]
  }
]