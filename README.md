# teamPl
该项目主要为了简易团队合作,支持上传各种文件,发布帖子
可以登录/注册
## 如何使用
#### 安装`Node.js`
[没有`Node.js`?戳我](https://nodejs.org/dist/v26.15.0/node-v26.15.0-x64.msi)\
**请确保安装了`Node.js`,否则无法编译**(等我打包为`.exe`)
```cmd
npm install
@REM 安装ngork等库(必要)
node server.js
@REM 启动服务
```
接下来就可以看到类似于:
```text
==============================================
  TeamPl 团队协作与文件共享平台
  本地地址:  http://localhost:3000
  站点地址:  http://localhost:3000
  默认管理员账号: __admin__
  默认管理员密码: 544ee891e67b2ab0f33077f8de9d0aead4df7fba111bcdfe0aa75aa75d3a1d90
  （该密码为字符串 "__admin__" 的 SHA256 值，登录时输入完整 64 位字符串）
==============================================
```
的输出,如果是初次启动,可能可以看到生成`__admin__`用户的信息
如果想要打开,用`本地地址`即可,默认配置下:`http://localhost:3000`这个即可打开
账号:`__admin__`
密码:`544ee891e67b2ab0f33077f8de9d0aead4df7fba111bcdfe0aa75aa75d3a1d90`
> [!WARNING]
> 记得修改管理员密码
> 防止管理员被盗号

> [!TIP]
> 初次启动`server.js`时,就会生成`uploads`,`data`,`avatars`目录

执行:
```cmd
ipconfig
```
可以获取内网IP,其他人即可连接上

剩余可以再看看(先体验)

