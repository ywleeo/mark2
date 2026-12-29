# 看见潮水的时间

![海边的日落](cover.svg "日落前的最后一分钟")<!--mark2-width:75%-->

## 放慢快门

光线变弱时，曝光时间会**成倍增加**。

| 快门 | 水面的质感 |
| --- | ---: |
| 1/4 秒 | 浪尖清晰 |
| 8 秒 | 柔和如雾 |

$$
t_{n} = t_{0} \times 2^{n}
$$

```python
def exposure(seconds, stops):
    return seconds * 2 ** stops
```

- [x] 架好相机
- [ ] 等下一次浪花
